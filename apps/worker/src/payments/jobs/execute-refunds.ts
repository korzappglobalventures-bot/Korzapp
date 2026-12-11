// Refund executor (docs/05-system-design.md s16-17, D3, D8). One pass lists the open refunds (payments.list_open_refunds) and
// pushes each toward a final state with the payment provider:
//   initiated -> provider.createRefund(refundKey = the refund's idempotency_key) -> api.mark_refund_pending
//   pending   -> provider.fetchRefundStatus -> api.apply_refund_processed / api.apply_refund_failed
// A provider that answers "processed"/"failed" at creation is applied in the same pass (after the refund is marked pending, because
// the apply functions find the refund by its provider refund id). The webhook consumer is the other path to the same apply functions.
// Every DB function is idempotent and the provider call is keyed on the refund's business key, so a retry, a crash between steps, or
// a second worker running the same pass is safe. One refund failing never stops the others: it is logged (refund id + error class,
// no payment details) and left for the next pass.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { PaymentProvider } from "../adapters/provider.js";
import type { Db, Log } from "../types.js";

export interface OpenRefund {
  refund_id: string;
  intent_id: string;
  provider: string;
  provider_payment_id: string;
  amount_paise: number | string;
  status: "initiated" | "pending";
  pa_refund_id: string | null;
  idempotency_key: string;
  initiated_at: string;
}

export interface RefundPassSummary {
  checked: number;
  processed: number;
  failed: number;
  pending: number;
  errors: number;
}

export interface RefundDeps {
  db: Db;
  providers: ReadonlyMap<string, PaymentProvider>;
  logger: Log;
}

const LIMIT = 50;

async function applyOutcome(
  db: Db,
  provider: string,
  paRefundId: string,
  st: { status: "pending" | "processed" | "failed"; failureCode?: string },
): Promise<"processed" | "failed" | "pending"> {
  if (st.status === "processed") {
    await db.query(`select api.apply_refund_processed($1, $2)`, [provider, paRefundId]);
  } else if (st.status === "failed") {
    await db.query(`select api.apply_refund_failed($1, $2, $3)`, [
      provider,
      paRefundId,
      st.failureCode ?? null,
    ]);
  }
  return st.status;
}

async function executeOne(
  deps: RefundDeps,
  r: OpenRefund,
): Promise<"processed" | "failed" | "pending"> {
  const provider = deps.providers.get(r.provider);
  if (!provider) throw new Error("unknown_provider");
  let paRefundId = r.pa_refund_id;
  if (r.status === "initiated" || !paRefundId) {
    const created = await provider.createRefund({
      providerPaymentId: r.provider_payment_id,
      refundKey: r.idempotency_key,
      amountPaise: Number(r.amount_paise),
    });
    paRefundId = created.paRefundId;
    await deps.db.query(`select api.mark_refund_pending($1::uuid, $2)`, [r.refund_id, paRefundId]);
    if (created.status !== "pending") {
      return applyOutcome(deps.db, r.provider, paRefundId, created);
    }
    return "pending"; // polled on the next pass (or settled by the webhook)
  }
  return applyOutcome(
    deps.db,
    r.provider,
    paRefundId,
    await provider.fetchRefundStatus(paRefundId),
  );
}

/** One pass over the open refunds. Throws only if the list itself cannot be read. */
export async function executeRefundsOnce(deps: RefundDeps): Promise<RefundPassSummary> {
  const summary: RefundPassSummary = { checked: 0, processed: 0, failed: 0, pending: 0, errors: 0 };
  const { rows } = await deps.db.query(`select payments.list_open_refunds($1::int) as r`, [LIMIT]);
  const list = ((rows[0] as { r?: unknown } | undefined)?.r ?? []) as OpenRefund[];
  for (const r of list) {
    summary.checked += 1;
    try {
      summary[await executeOne(deps, r)] += 1;
    } catch (err) {
      summary.errors += 1;
      deps.logger.error(
        {
          refund_id: r.refund_id,
          error_class: err instanceof Error ? err.constructor.name : typeof err,
          reason: err instanceof Error ? err.message.slice(0, 200) : undefined,
        },
        "refund executor: refund left for the next pass",
      );
    }
  }
  if (summary.checked > 0) deps.logger.info({ ...summary }, "refund executor: pass done");
  return summary;
}

/** Starts the pass loop; returns a stop function (no new pass starts after it is called). */
export function startRefundExecutor(
  providers: ReadonlyMap<string, PaymentProvider>,
  intervalMs = 5000,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      const client = await getPool().connect();
      try {
        await executeRefundsOnce({ db: client, providers, logger });
      } finally {
        client.release();
      }
    } catch (err) {
      logger.error({ err }, "refund executor: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
