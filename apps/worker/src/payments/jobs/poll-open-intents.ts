// "Debited, no webhook" polling job SKELETON (docs/05-system-design.md s29): the worker polls the provider at T+5 / 15 / 60 minutes
// for intents that are still open. SUCCESS -> apply the capture (idempotent on the payment id, so a webhook arriving later is a
// no-op); FAILED -> apply the failure; PENDING -> leave it for the next checkpoint (NO blind refund); anything ambiguous (the
// provider does not know the order, or reports success with an unusable amount) -> reported back as `ambiguous` for a finance
// ticket (the ticket itself is not built). Scheduled by the single payments poller (poller/handlers.ts, RAZORPAY-PLAN D4, slice S6), which calls it
// with the first checkpoint on a fixed gap; the poller owns the lease, the backoff and the pacing. Any caller may still pass another checkpoint:
// it lists every open intent at least that old.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { PaymentProvider } from "../adapters/provider.js";
import type { Log, PoolLike } from "../types.js";

export const POLL_CHECKPOINT_MINUTES = [5, 15, 60] as const;

export interface PollSummary {
  checked: number;
  captured: number;
  failed: number;
  pending: number;
  ambiguous: Array<{ intentId: string; providerOrderId: string; reason: string }>;
  errors: number;
}

export async function pollOpenIntents(
  providers: ReadonlyMap<string, PaymentProvider>,
  minAgeMinutes: number,
  opts: {
    limit?: number;
    pool?: PoolLike;
    log?: Log;
    /** The poller only asks real providers: a row of a provider that is not registered is skipped without a finance-ticket line (the mock's dev rows). */
    skipUnknownProviders?: boolean;
    /** Pause between provider calls (a pacing guard, RAZORPAY-PLAN D4). Default none. */
    paceMs?: number;
  } = {},
): Promise<PollSummary> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const summary: PollSummary = {
    checked: 0,
    captured: 0,
    failed: 0,
    pending: 0,
    ambiguous: [],
    errors: 0,
  };
  const client = await pool.connect();
  try {
    const { rows } = await client.query(
      `select intent_id, order_id, provider, provider_order_id, amount_paise from payments.list_open_intents($1::int, $2::int)`,
      [minAgeMinutes, opts.limit ?? 100],
    );
    for (const row of rows as Array<{
      intent_id: string;
      provider: string;
      provider_order_id: string;
      amount_paise: string | number;
    }>) {
      const provider = providers.get(row.provider);
      if (!provider && opts.skipUnknownProviders) continue;
      summary.checked += 1;
      if (provider && opts.paceMs && summary.checked > 1) {
        await new Promise((r) => setTimeout(r, opts.paceMs));
      }
      if (!provider) {
        summary.ambiguous.push({
          intentId: row.intent_id,
          providerOrderId: row.provider_order_id,
          reason: "unknown_provider",
        });
        continue;
      }
      try {
        const st = await provider.fetchPaymentStatus(row.provider_order_id);
        if (st.status === "SUCCESS") {
          if (!Number.isSafeInteger(st.amountPaise) || st.amountPaise <= 0) {
            summary.ambiguous.push({
              intentId: row.intent_id,
              providerOrderId: row.provider_order_id,
              reason: "unusable_amount",
            });
            continue;
          }
          // an amount that differs from the intent is recorded by the RPC (amount_mismatch), not decided here
          await client.query(`select api.apply_payment_captured($1, $2, $3, $4::bigint, $5)`, [
            row.provider,
            row.provider_order_id,
            st.providerPaymentId,
            String(st.amountPaise),
            st.method,
          ]);
          summary.captured += 1;
        } else if (st.status === "FAILED") {
          await client.query(`select api.apply_payment_failed($1, $2, $3, $4)`, [
            row.provider,
            row.provider_order_id,
            st.providerPaymentId,
            st.failureCode,
          ]);
          summary.failed += 1;
        } else if (st.status === "PENDING") {
          summary.pending += 1;
        } else {
          summary.ambiguous.push({
            intentId: row.intent_id,
            providerOrderId: row.provider_order_id,
            reason: "provider_does_not_know_order",
          });
        }
      } catch (err) {
        summary.errors += 1;
        log.error({ err, intent_id: row.intent_id }, "payments poll: intent failed");
      }
    }
    if (summary.ambiguous.length > 0) {
      log.warn(
        { count: summary.ambiguous.length },
        "payments poll: ambiguous intents need a finance ticket",
      );
    }
    return summary;
  } finally {
    client.release();
  }
}
