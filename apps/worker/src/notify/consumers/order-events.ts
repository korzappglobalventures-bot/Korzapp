// Notification STUB consumer (docs/PHASES.md 5.3 thin path): reads order.placed / order.confirmed
// from the pgmq `notify` lane and writes one structured log line per event. Nothing is sent.
// Idempotency: platform.inbox (consumer, event_id) in the same transaction as the archive
// (docs/DBSCHEMA.md 4.2). Failures leave the message to reappear after the visibility timeout;
// past MAX_READS it is moved to notify_dlq (docs/DBSCHEMA.md 4.3, "read_ct > 5").
import { z } from "zod";
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";

export const CONSUMER = "notify.order_events";
const QUEUE = "notify";
const DLQ = "notify_dlq";
const VISIBILITY_SECONDS = 30;
const BATCH_SIZE = 20;
const MAX_READS = 5;

const Envelope = z.object({
  event_id: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]),
  event_type: z.string().min(1),
  aggregate_seq: z.union([z.string(), z.number()]).optional(),
  payload: z.object({
    order_id: z.string().min(1),
    order_no: z.union([z.string(), z.number()]).optional(),
    seller_ids: z.array(z.string()).nullish(),
  }),
});

const HANDLED = new Set(["order.placed", "order.confirmed"]);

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

async function deadLetter(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.send($1, $2::jsonb)`, [DLQ, JSON.stringify(row.message ?? null)]);
  await db.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
}

async function handleOne(client: Db, row: PgmqRow, log: Log): Promise<void> {
  const type = (row.message as { event_type?: unknown } | null)?.event_type;
  if (typeof type === "string" && !HANDLED.has(type)) {
    await client.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
    log.info({ msg_id: row.msg_id, event_type: type }, "notify consumer: ignored event type");
    return;
  }
  const parsed = Envelope.safeParse(row.message);
  if (!parsed.success) {
    log.warn({ msg_id: row.msg_id }, "notify consumer: malformed message sent to DLQ");
    await deadLetter(client, row);
    return;
  }
  const ev = parsed.data;
  await client.query("begin");
  try {
    const ins = await client.query(
      `insert into platform.inbox (consumer, event_id) values ($1, $2::bigint)
       on conflict do nothing returning event_id`,
      [CONSUMER, String(ev.event_id)],
    );
    if (ins.rows.length > 0) {
      // No personal data: no phone, address or names (docs/RULES.md).
      log.info(
        {
          event_type: ev.event_type,
          event_id: String(ev.event_id),
          order_id: ev.payload.order_id,
          order_no: ev.payload.order_no,
          aggregate_seq: ev.aggregate_seq,
          seller_count: ev.payload.seller_ids?.length ?? 0,
        },
        "notification stub: would notify",
      );
    } else {
      log.info({ event_id: String(ev.event_id) }, "notify consumer: duplicate skipped");
    }
    await client.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  }
}

/** One poll pass. Returns the number of messages read. Never throws for a bad message. */
export async function consumeOrderEventsOnce(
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
        log.error(
          { err, msg_id: row.msg_id, read_ct: row.read_ct },
          "notify consumer: handler failed",
        );
        if (row.read_ct > MAX_READS) {
          await deadLetter(client, row).catch((e: unknown) =>
            log.error({ err: e, msg_id: row.msg_id }, "notify consumer: DLQ move failed"),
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
export function startOrderEventsConsumer(intervalMs = 1000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try {
      n = await consumeOrderEventsOnce();
    } catch (err) {
      logger.error({ err }, "notify consumer: poll failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), n >= BATCH_SIZE ? 0 : intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
