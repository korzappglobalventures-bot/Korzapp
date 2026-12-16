// Notification PLANNER: reads outbox events from the pgmq `notify` lane and asks the database (notify.plan_event, migration 0151) which messages
// each one produces. The rules, recipients and templates are data in the database; this file moves messages. It replaces the stub consumer
// (order.placed / order.confirmed, log only) of milestone M1.
// Idempotency: platform.inbox (consumer, event_id) in the same transaction as the archive (docs/DBSCHEMA.md 4.2), and notify.job's unique key
// behind it. A failure leaves the message to reappear after the visibility timeout; past MAX_READS, or at once for a poison event, it moves to
// notify_dlq (docs/DBSCHEMA.md 4.3).
import { z } from "zod";
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";

export const CONSUMER = "notify.planner";
const QUEUE = "notify";
const DLQ = "notify_dlq";
const VISIBILITY_SECONDS = 30;
const BATCH_SIZE = 20;
const MAX_READS = 5;
const RULE_CACHE_MS = 60_000;

const Envelope = z
  .object({
    event_id: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]),
    event_type: z.string().min(1).max(80),
    aggregate_id: z.union([z.string(), z.number()]).nullish(),
    payload: z.record(z.string(), z.unknown()).nullish(),
  })
  .passthrough();

interface PgmqRow {
  msg_id: string;
  read_ct: number;
  message: unknown;
}
interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null }>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
interface PoolLike {
  connect(): Promise<Db & { release(): void }>;
}
interface Log {
  info(o: object, m: string): void;
  warn(o: object, m: string): void;
  error(o: object, m: string): void;
}

// Event types that have at least one enabled rule. Everything else is archived without a transaction (the lane also carries cms.*, maker.*, return.*).
// Fail open: if the lookup fails, every event goes to plan_event, which is cheap and correct.
let ruleTypes: { at: number; types: Set<string> } | undefined;
export function resetRuleCache(): void {
  ruleTypes = undefined;
}
async function hasRule(db: Db, type: string): Promise<boolean> {
  const now = Date.now();
  if (!ruleTypes || now - ruleTypes.at > RULE_CACHE_MS) {
    try {
      const { rows } = await db.query(
        `select distinct event_type from notify.event_rule where enabled`,
      );
      ruleTypes = {
        at: now,
        types: new Set(rows.map((r: { event_type: string }) => r.event_type)),
      };
    } catch {
      return true;
    }
  }
  return ruleTypes.types.has(type);
}

async function deadLetter(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.send($1, $2::jsonb)`, [DLQ, JSON.stringify(row.message ?? null)]);
  await db.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
}

async function handleOne(client: Db, row: PgmqRow, log: Log): Promise<void> {
  const parsed = Envelope.safeParse(row.message);
  if (!parsed.success) {
    log.warn({ msg_id: row.msg_id }, "notify planner: malformed message sent to DLQ");
    await deadLetter(client, row);
    return;
  }
  const ev = parsed.data;
  if (!(await hasRule(client, ev.event_type))) {
    await client.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
    return;
  }
  await client.query("begin");
  try {
    const ins = await client.query(
      `insert into platform.inbox (consumer, event_id) values ($1, $2::bigint) on conflict do nothing returning event_id`,
      [CONSUMER, String(ev.event_id)],
    );
    if (ins.rows.length > 0) {
      const planned = await client.query(`select notify.plan_event($1::jsonb) as n`, [
        JSON.stringify(row.message),
      ]);
      // no personal data in the log: event type, ids and a count
      log.info(
        { event_type: ev.event_type, event_id: String(ev.event_id), jobs: planned.rows[0]?.n ?? 0 },
        "notify planner: planned",
      );
    } else {
      log.info({ event_id: String(ev.event_id) }, "notify planner: duplicate skipped");
    }
    await client.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  }
}

/** One poll pass. Returns the number of messages read. Never throws for a bad message. */
export async function consumeNotifyEventsOnce(
  pool: PoolLike = getPool() as unknown as PoolLike,
  log: Log = logger,
): Promise<number> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      `select msg_id, read_ct, message from pgmq.read($1, $2, $3)`,
      [QUEUE, VISIBILITY_SECONDS, BATCH_SIZE],
    );
    for (const row of rows as PgmqRow[]) {
      try {
        await handleOne(client, row, log);
      } catch (err) {
        const poison = err instanceof Error && /invalid_input/.test(err.message);
        log.error(
          { err, msg_id: row.msg_id, read_ct: row.read_ct },
          "notify planner: handler failed",
        );
        if (poison || row.read_ct > MAX_READS) {
          await deadLetter(client, row).catch((e: unknown) =>
            log.error({ err: e, msg_id: row.msg_id }, "notify planner: DLQ move failed"),
          );
        }
      }
    }
    return rows.length;
  } finally {
    client.release();
  }
}

/** Starts the poll loop; returns a stop function (no new pass starts after it is called). */
export function startNotifyPlanner(intervalMs = 1000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try {
      n = await consumeNotifyEventsOnce();
    } catch (err) {
      logger.error({ err }, "notify planner: poll failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), n >= BATCH_SIZE ? 0 : intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
