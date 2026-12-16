// Hyperlocal webhook consumer (docs/05-system-design.md D8, docs/HYPERLOCAL-PLAN.md). Reads the pgmq `delivery` lane:
//   { kind: "webhook", provider, raw_body, headers }   put there by the hyperlocal-webhook Edge Function (api.enqueue_delivery_webhook)
// Per message, in ONE transaction: verify the signature (nothing from the body is used before that), parse, and apply every event through
// logistics.apply_provider_event (dedupe, rank rule, shipment walk, raw payload kept). An event for a booking we do not know yet (the partner was faster than our
// own write of the booking id) throws so the transaction rolls back and the message comes back after the visibility timeout; past MAX_READS it goes to
// delivery_dlq. A body that fails verification is dropped and logged without its content. Outbox events the relay publishes to the same lane
// (shipment.*, hyperlocal.*) are archived without action here.
import { z } from "zod";
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { WebhookParseError } from "../adapters/provider.js";
import type { HyperlocalRegistry } from "../registry.js";
import type { Db, Log, PoolLike } from "../types.js";

const QUEUE = "delivery";
const DLQ = "delivery_dlq";
const VISIBILITY_SECONDS = 30;
const BATCH_SIZE = 20;
const MAX_READS = 5;

const WebhookMessage = z.object({
  kind: z.literal("webhook"),
  provider: z.string().min(1).max(64),
  raw_body: z
    .string()
    .min(1)
    .max(256 * 1024),
  headers: z.record(z.string(), z.string()).default({}),
});

interface PgmqRow {
  msg_id: string;
  read_ct: number;
  message: unknown;
}

export class UnknownBookingError extends Error {
  constructor(readonly externalId: string) {
    super("unknown_booking");
    this.name = "UnknownBookingError";
  }
}

export type ApplyOutcome =
  | { kind: "unverified" }
  | { kind: "unreadable"; reason: string }
  | { kind: "unknown_provider" }
  | { kind: "applied"; results: string[] };

/** Verify, parse and apply one webhook body inside the caller's transaction. Used by the queue consumer and, in dev, by the mock simulator. */
export async function applyWebhookBody(
  db: Db,
  providers: HyperlocalRegistry,
  providerName: string,
  rawBody: string,
  headers: Record<string, string>,
): Promise<ApplyOutcome> {
  const provider = providers.get(providerName);
  if (!provider) return { kind: "unknown_provider" };
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  if (!(await provider.verifyWebhook(rawBody, lower))) return { kind: "unverified" };
  let events;
  try {
    events = provider.parseWebhook(rawBody);
  } catch (err) {
    if (err instanceof WebhookParseError) return { kind: "unreadable", reason: err.message };
    throw err;
  }
  const results: string[] = [];
  for (const e of events) {
    const r = await db.query(
      `select logistics.apply_provider_event($1, $2, $3, $4, $5::timestamptz, $6::jsonb, $7::jsonb) as r`,
      [
        providerName,
        e.eventKey,
        e.externalId,
        e.status,
        e.occurredAt.toISOString(),
        JSON.stringify(e.extra),
        JSON.stringify(e.redacted),
      ],
    );
    const result = (r.rows[0]?.r as { result?: string } | undefined)?.result ?? "unknown";
    if (result === "unknown_booking") throw new UnknownBookingError(e.externalId);
    results.push(result);
  }
  return { kind: "applied", results };
}

async function archive(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
}

async function deadLetter(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.send($1, $2::jsonb)`, [DLQ, JSON.stringify(row.message ?? null)]);
  await archive(db, row);
}

async function handleOne(
  client: Db,
  row: PgmqRow,
  providers: HyperlocalRegistry,
  log: Log,
): Promise<void> {
  const kind = (row.message as { kind?: unknown } | null)?.kind;
  if (kind !== "webhook") {
    await archive(client, row);
    return;
  }
  const msg = WebhookMessage.safeParse(row.message);
  if (!msg.success) {
    log.warn({ msg_id: row.msg_id }, "delivery consumer: malformed webhook message sent to DLQ");
    await deadLetter(client, row);
    return;
  }
  await client.query("begin");
  try {
    const out = await applyWebhookBody(
      client,
      providers,
      msg.data.provider,
      msg.data.raw_body,
      msg.data.headers,
    );
    if (out.kind === "applied") {
      await archive(client, row);
      await client.query("commit");
      log.info(
        { provider: msg.data.provider, results: out.results },
        "delivery consumer: webhook applied",
      );
      return;
    }
    await client.query("rollback");
    // none of these can succeed on retry: the body is never stored
    if (out.kind === "unverified")
      log.warn(
        { msg_id: row.msg_id, provider: msg.data.provider },
        "delivery consumer: bad signature, event ignored",
      );
    else if (out.kind === "unreadable")
      log.warn(
        { msg_id: row.msg_id, reason: out.reason },
        "delivery consumer: unreadable webhook sent to DLQ",
      );
    else
      log.warn(
        { msg_id: row.msg_id, provider: msg.data.provider },
        "delivery consumer: unknown provider sent to DLQ",
      );
    if (out.kind === "unverified") await archive(client, row);
    else await deadLetter(client, row);
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  }
}

/** One poll pass. Returns the number of messages read. Never throws for a bad message. */
export async function consumeDeliveryOnce(
  providers: HyperlocalRegistry,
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
        await handleOne(client, row, providers, log);
      } catch (err) {
        const unknown = err instanceof UnknownBookingError;
        log.error(
          {
            err: unknown ? undefined : err,
            msg_id: row.msg_id,
            read_ct: row.read_ct,
            unknown_booking: unknown,
          },
          "delivery consumer: handler failed, will retry",
        );
        if (row.read_ct > MAX_READS) {
          await deadLetter(client, row).catch((e: unknown) =>
            log.error({ err: e, msg_id: row.msg_id }, "delivery consumer: DLQ move failed"),
          );
        }
      }
    }
    return rows.length;
  } finally {
    client.release();
  }
}

export function startDeliveryConsumer(
  providers: HyperlocalRegistry,
  intervalMs = 1000,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try {
      n = await consumeDeliveryOnce(providers);
    } catch (err) {
      logger.error({ err }, "delivery consumer: poll failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), n >= BATCH_SIZE ? 0 : intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
