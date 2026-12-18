// Payments webhook consumer (docs/05-system-design.md s28 step 4-5, D8). Reads webhook messages from the pgmq `payments` lane:
//   { kind: "webhook", provider, raw_body, headers }
// and, per message and in ONE transaction: verify the signature (the payload is never trusted before that), record the event
// (dedupe through payments.record_webhook_event), apply it (api.apply_payment_captured / apply_payment_failed, or
// api.apply_refund_processed / apply_refund_failed for refund.* events), mark it, archive.
// Failures roll the transaction back, so the dedupe key is NOT consumed and the message reappears after the visibility timeout;
// past MAX_READS it goes to payments_dlq (docs/DBSCHEMA.md 4.3). An unverified body is recorded as evidence (signature_ok = false,
// never claims the dedupe key) and dropped. Outbox events the relay publishes to the same lane (payment.*, refund.*) are archived
// without action here: no other consumer reads this lane yet. When one is added, fan out like NOTIFY_FANOUT in the relay.
import { createHash } from "node:crypto";
import { z } from "zod";
import { loadConfig } from "../../core/config.js";
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { buildMockProvider } from "../adapters/mock-provider.js";
import { type PaymentProvider, WebhookParseError } from "../adapters/provider.js";
import { RazorpayProvider } from "../adapters/razorpay-provider.js";
import { guardKeyId, parseSecretList } from "../adapters/razorpay-http.js";
import type { Db, Log, PoolLike } from "../types.js";

const QUEUE = "payments";
const DLQ = "payments_dlq";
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

export type ProviderRegistry = ReadonlyMap<string, PaymentProvider>;

async function archive(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.archive($1, $2::bigint)`, [QUEUE, row.msg_id]);
}

async function deadLetter(db: Db, row: PgmqRow): Promise<void> {
  await db.query(`select pgmq.send($1, $2::jsonb)`, [DLQ, JSON.stringify(row.message ?? null)]);
  await archive(db, row);
}

async function inTx(client: Db, fn: () => Promise<void>): Promise<void> {
  await client.query("begin");
  try {
    await fn();
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  }
}

async function handleOne(
  client: Db,
  row: PgmqRow,
  providers: ProviderRegistry,
  log: Log,
): Promise<void> {
  const kind = (row.message as { kind?: unknown } | null)?.kind;
  if (kind !== "webhook") {
    await archive(client, row);
    log.info({ msg_id: row.msg_id }, "payments consumer: not a webhook message, archived");
    return;
  }
  const msg = WebhookMessage.safeParse(row.message);
  if (!msg.success) {
    log.warn({ msg_id: row.msg_id }, "payments consumer: malformed webhook message sent to DLQ");
    await deadLetter(client, row);
    return;
  }
  const { provider: providerName, raw_body: rawBody } = msg.data;
  const headers = Object.fromEntries(
    Object.entries(msg.data.headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const provider = providers.get(providerName);
  if (!provider) {
    log.warn(
      { msg_id: row.msg_id, provider: providerName },
      "payments consumer: unknown provider, sent to DLQ",
    );
    await deadLetter(client, row);
    return;
  }

  // 1. signature first: nothing from the body is used before this
  if (!(await provider.verifyWebhookSignature(rawBody, headers))) {
    const digest = createHash("sha256").update(rawBody, "utf8").digest("hex");
    await inTx(client, async () => {
      await client.query(`select payments.record_webhook_event($1, $2, $3, false, $4::jsonb)`, [
        providerName,
        `unverified:${digest}`,
        "unverified",
        JSON.stringify({ reason: "bad_signature", body_sha256: digest }), // the body itself is not stored
      ]);
      await archive(client, row);
    });
    log.warn(
      { msg_id: row.msg_id, provider: providerName },
      "payments consumer: bad signature, event ignored",
    );
    return;
  }

  // 2. parse the verified body; a verified but unreadable body cannot succeed on retry
  let ev;
  try {
    ev = provider.parseWebhook(rawBody, headers);
  } catch (err) {
    if (err instanceof WebhookParseError) {
      // A dispute notice that cannot be read means no dispute row, no release block and no deadline (0205 shows the count to finance): log it loudly.
      const level = /dispute/i.test(err.message) ? "error" : "warn";
      log[level](
        { msg_id: row.msg_id, provider: providerName, reason: err.message },
        "payments consumer: unreadable webhook sent to DLQ",
      );
      await deadLetter(client, row);
      return;
    }
    throw err;
  }

  // 3. record + apply + archive atomically
  await inTx(client, async () => {
    const rec = await client.query(
      `select payments.record_webhook_event($1, $2, $3, true, $4::jsonb) as r`,
      [providerName, ev.eventId, ev.eventType, JSON.stringify(ev.redactedPayload)],
    );
    const recorded = rec.rows[0]?.r as
      { duplicate?: boolean; webhook_event_id?: number | string } | undefined;
    if (!recorded || recorded.duplicate) {
      log.info(
        { event_id: ev.eventId, provider: providerName },
        "payments consumer: duplicate webhook skipped",
      );
      await archive(client, row);
      return;
    }
    let result: string | undefined;
    if (ev.kind === "captured") {
      const r = await client.query(
        `select api.apply_payment_captured($1, $2, $3, $4::bigint, $5) as r`,
        [providerName, ev.providerOrderId, ev.providerPaymentId, String(ev.amountPaise), ev.method],
      );
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    } else if (ev.kind === "failed") {
      const r = await client.query(`select api.apply_payment_failed($1, $2, $3, $4) as r`, [
        providerName,
        ev.providerOrderId,
        ev.providerPaymentId,
        ev.failureCode,
      ]);
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    } else if (
      ev.kind === "refund_created" ||
      ev.kind === "refund_processed" ||
      ev.kind === "refund_failed"
    ) {
      // One function for all three: it finds the refund by the provider refund id, else by notes.korza_refund_id, else by the receipt, so an event that
      // arrives before mark_refund_pending (the 0044 gap) is applied to the right refund and in any order (RAZORPAY-PLAN D2, S3).
      const r = await client.query(
        `select api.apply_refund_event($1, $2, $3, $4, $5, $6::bigint, $7) as r`,
        [
          providerName,
          ev.kind.slice("refund_".length),
          ev.providerRefundId,
          ev.notes?.["korza_refund_id"] ?? null,
          ev.receipt ?? null,
          ev.amountPaise === null ? null : String(ev.amountPaise),
          ev.failureCode,
        ],
      );
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    } else if (ev.kind === "dispute" && ev.dispute) {
      // One function for all six dispute events, in any order: it matches the payment (order id, else payment id), moves the row forward only,
      // blocks release while open, books a lost one once and raises the alert (RAZORPAY-PLAN S7, migration 0192).
      const d = ev.dispute;
      const r = await client.query(
        `select api.apply_dispute_event($1, $2, $3, $4, $5, $6::bigint, $7::bigint, $8, $9, $10::timestamptz, $11::timestamptz, $12::timestamptz) as r`,
        [
          providerName,
          d.event,
          d.providerDisputeId,
          d.providerPaymentId,
          ev.providerOrderId,
          String(d.amountPaise),
          d.amountDeductedPaise === null ? null : String(d.amountDeductedPaise),
          d.reasonCode,
          d.phase,
          d.respondBy,
          d.raisedAt,
          d.eventAt,
        ],
      );
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    } else if (ev.kind === "account" && ev.account) {
      // A linked-account state change (S4): idempotent on the event id, safe out of order (provider time), never creates an account we do not know.
      // An event for an unknown account is kept as evidence only; the status poll repairs it once our ids are stored.
      const a = ev.account;
      const r = await client.query(
        `select api.linked_account_apply_event($1, $2, $3, $4, $5, $6::timestamptz, $7::jsonb, 'webhook') as r`,
        [
          providerName,
          ev.eventId,
          ev.eventType,
          a.providerAccountId,
          a.toState,
          a.eventAt ?? new Date().toISOString(),
          a.toState === "needs_clarification" ? JSON.stringify(a.requirements) : null,
        ],
      );
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    } else if (ev.kind === "transfer" && ev.transfer) {
      // A transfer event prompts the same forward-only observation the poller applies (RAZORPAY-PLAN S5, migration 0202): a held transfer that the
      // provider shows moved goes to the converse guard, never to an automatic reversal. An unknown transfer is ignored (the reconciliation flags it).
      const t = ev.transfer;
      const r = await client.query(`select api.transfer_apply_event($1, $2, $3, $4::jsonb) as r`, [
        providerName,
        t.providerTransferId,
        t.korzaTransferId,
        JSON.stringify({
          status: t.status,
          settlement_status: t.settlementStatus,
          on_hold: t.onHold,
          amount: t.amountPaise === null ? null : String(t.amountPaise),
          amount_reversed: t.amountReversedPaise === null ? null : String(t.amountReversedPaise),
          recipient: t.recipient,
        }),
      ]);
      result = (r.rows[0]?.r as { result?: string } | undefined)?.result;
    }
    await client.query(`select payments.mark_webhook_event($1::bigint, $2)`, [
      String(recorded.webhook_event_id),
      ev.kind === "other" ? "ignored" : "processed",
    ]);
    await archive(client, row);
    const line = { event_id: ev.eventId, event_type: ev.eventType, provider: providerName, result };
    if (
      result === "amount_mismatch" ||
      result === "duplicate_capture" ||
      result === "cancelled_late_capture" ||
      result === "pa_refund_id_mismatch" ||
      result === "ignored_manual" ||
      result === "manual" ||
      result === "conflict" ||
      result === "lost_unmatched" ||
      result === "unknown_account" ||
      result === "illegal_move"
    ) {
      log.warn(line, "payments consumer: webhook applied, needs finance attention");
    } else {
      log.info(line, "payments consumer: webhook applied");
    }
  });
}

/** One poll pass. Returns the number of messages read. Never throws for a bad message. */
export async function consumePaymentsOnce(
  providers: ProviderRegistry,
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
        log.error(
          { err, msg_id: row.msg_id, read_ct: row.read_ct },
          "payments consumer: handler failed",
        );
        if (row.read_ct > MAX_READS) {
          await deadLetter(client, row).catch((e: unknown) =>
            log.error({ err: e, msg_id: row.msg_id }, "payments consumer: DLQ move failed"),
          );
        }
      }
    }
    return rows.length;
  } finally {
    client.release();
  }
}

/**
 * Providers enabled by configuration. The mock is off in production unless MOCK_PA_WEBHOOK_SECRET is set. Razorpay needs all three
 * RAZORPAY_* settings and a key id that passes guardKeyId (live refused in S1, test refused in production); a bad key stops the
 * worker at start with a message that never contains the key.
 */
export function buildProviderRegistry(
  cfg: Pick<
    ReturnType<typeof loadConfig>,
    | "NODE_ENV"
    | "MOCK_PA_WEBHOOK_SECRET"
    | "RAZORPAY_KEY_ID"
    | "RAZORPAY_KEY_SECRET"
    | "RAZORPAY_WEBHOOK_SECRETS"
  > = loadConfig(),
): ProviderRegistry {
  const m = new Map<string, PaymentProvider>();
  const mock = buildMockProvider(cfg);
  if (mock) m.set(mock.name, mock);
  const secrets = parseSecretList(cfg.RAZORPAY_WEBHOOK_SECRETS);
  if (cfg.RAZORPAY_KEY_ID && cfg.RAZORPAY_KEY_SECRET && secrets.length > 0) {
    guardKeyId(
      cfg.RAZORPAY_KEY_ID,
      cfg.NODE_ENV === "production"
        ? "production"
        : cfg.NODE_ENV === "test"
          ? "test"
          : "development",
    );
    m.set(
      "razorpay",
      new RazorpayProvider({
        keyId: cfg.RAZORPAY_KEY_ID,
        keySecret: cfg.RAZORPAY_KEY_SECRET,
        webhookSecrets: secrets,
      }),
    );
  }
  return m;
}

/** Starts the poll loop; returns a stop function (no new pass starts after it is called). */
export function startPaymentsConsumer(providers: ProviderRegistry, intervalMs = 1000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try {
      n = await consumePaymentsOnce(providers);
    } catch (err) {
      logger.error({ err }, "payments consumer: poll failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), n >= BATCH_SIZE ? 0 : intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
