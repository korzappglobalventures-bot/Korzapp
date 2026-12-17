// Refund executor (docs/05-system-design.md s16-17, D3, D8; docs/RAZORPAY-PLAN.md D1, G2, G3, J "S3"). One pass
//   1. asks the database for duplicate payments that have no refund yet and requests the refund of each (api.request_duplicate_refund), then
//   2. lists the open refunds (api.refund_work_list) and pushes each toward a final state with the payment provider:
//        initiated -> provider.createRefund -> api.mark_refund_pending (-> apply when the provider already answered processed or failed)
//        pending   -> provider.fetchRefundStatus -> api.apply_refund_processed / api.apply_refund_event(failed)
// A REAL provider call is wrapped in an action row (payments.provider_action, written before the call, resolved after it): the wire key is the idempotency
// header AND the receipt, notes carry korza_refund_id. If the process dies between the provider's answer and our write, the row stays 'intended';
// two minutes later the next pass FETCHES the provider's refunds of that payment and adopts ours, and only if none exists calls again (the header makes
// even that safe). A blind retry never happens.
// A refusal is a state, not an error: not enough balance -> awaiting_float (api.refund_hold_awaiting_float, finance adds funds and releases it);
// a payment the provider cannot refund (older than its limit, already refunded) -> manual (api.refund_mark_manual, the finance desk). The kill switch
// payments.refund.provider_disabled sends every real-provider refund to manual instead of calling the provider (the plan's rollback).
// The mock provider keeps its dev behaviour: no action row, deterministic ids. Every DB function is idempotent; one refund failing never stops the
// others: it is logged (refund id + error class, no payment details) and left for the next pass. The webhook consumer is the other path to the same state.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import {
  type CreateRefundInput,
  type FoundRefund,
  type PaymentProvider,
  type ProviderRefundStatus,
  ProviderRefundError,
} from "../adapters/provider.js";
import type { Db, Log } from "../types.js";
import { prepareRefund, refundWithReversal } from "./refund-with-reversal.js";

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
  // added by api.refund_work_list (0183); optional so older rows and the mock path still type-check
  reason?: string;
  attempt_id?: string | null;
  shipment_id?: string | null;
  call_no?: number;
  action_key?: string;
  wire_key?: string;
  wire_kind?: string;
  speed?: "normal" | "optimum" | null;
  provider_disabled?: boolean;
  action_status?: "intended" | "done" | "failed" | "unknown" | null;
  action_age_seconds?: number | null;
  action_provider_id?: string | null;
  action_result_code?: string | null;
}

export interface RefundPassSummary {
  checked: number;
  processed: number;
  failed: number;
  pending: number;
  /** awaiting float or sent to the finance desk (manual) in this pass */
  held: number;
  /** duplicate payments for which a refund was requested in this pass */
  duplicates: number;
  errors: number;
}

export interface RefundDeps {
  db: Db;
  providers: ReadonlyMap<string, PaymentProvider>;
  logger: Log;
}

type Outcome = "processed" | "failed" | "pending" | "held";

const LIMIT = 50;
/** An action row still 'intended' or 'unknown' after this long is resolved by fetching (a call that is still running finishes well within it). */
const RECHECK_AFTER_SECONDS = 120;

function refundInput(r: OpenRefund): CreateRefundInput {
  return {
    providerPaymentId: r.provider_payment_id,
    refundKey: r.idempotency_key,
    amountPaise: Number(r.amount_paise),
    notes: { korza_refund_id: r.refund_id },
    ...(r.wire_key ? { wireKey: r.wire_key, receipt: r.wire_key } : {}),
    ...(r.speed ? { speed: r.speed } : {}),
    ...(r.attempt_id ? { attemptId: r.attempt_id } : {}),
  };
}

async function applyOutcome(
  db: Db,
  r: OpenRefund,
  paRefundId: string,
  st: ProviderRefundStatus,
): Promise<Outcome> {
  if (st.status === "processed") {
    await db.query(`select api.apply_refund_processed($1, $2)`, [r.provider, paRefundId]);
    return "processed";
  }
  if (st.status === "failed") {
    if (r.provider === "mock") {
      await db.query(`select api.apply_refund_failed($1, $2, $3)`, [
        r.provider,
        paRefundId,
        st.failureCode ?? null,
      ]);
      return "failed";
    }
    // a real provider's failed refund is not dropped: the customer is still owed the money, so it becomes a manual refund (plan G2)
    await db.query(`select api.apply_refund_event($1, 'failed', $2, $3, null, null, $4)`, [
      r.provider,
      paRefundId,
      r.refund_id,
      st.failureCode ?? null,
    ]);
    return "held";
  }
  return "pending";
}

async function resolveAction(
  deps: RefundDeps,
  r: OpenRefund,
  status: "done" | "failed" | "unknown",
  providerId: string | null,
  code: string | null,
): Promise<void> {
  await deps.db.query(`select payments.provider_action_resolve($1, $2, $3, $4)`, [
    r.action_key,
    status,
    providerId,
    code,
  ]);
}

async function toManual(deps: RefundDeps, r: OpenRefund, code: string): Promise<Outcome> {
  await deps.db.query(`select api.refund_mark_manual($1::uuid, $2)`, [r.refund_id, code]);
  deps.logger.error(
    { refund_id: r.refund_id, code },
    "refund executor: refund needs the finance desk (manual)",
  );
  return "held";
}

async function toAwaitingFloat(deps: RefundDeps, r: OpenRefund): Promise<Outcome> {
  await deps.db.query(`select api.refund_hold_awaiting_float($1::uuid)`, [r.refund_id]);
  deps.logger.error(
    { refund_id: r.refund_id },
    "refund executor: not enough balance at the provider, refund is awaiting float",
  );
  return "held";
}

/** The provider holds this refund: remember its id (idempotent when the webhook got there first) and apply a final answer at once. */
async function adopt(
  deps: RefundDeps,
  provider: PaymentProvider,
  r: OpenRefund,
  paRefundId: string,
  known: ProviderRefundStatus | null,
): Promise<Outcome> {
  await deps.db.query(`select api.mark_refund_pending($1::uuid, $2)`, [r.refund_id, paRefundId]);
  const st = known ?? (await provider.fetchRefundStatus(paRefundId));
  return applyOutcome(deps.db, r, paRefundId, st);
}

async function adoptFound(
  deps: RefundDeps,
  provider: PaymentProvider,
  r: OpenRefund,
  found: FoundRefund,
): Promise<Outcome> {
  await resolveAction(deps, r, "done", found.paRefundId, "adopted");
  return adopt(deps, provider, r, found.paRefundId, found);
}

async function refuse(
  deps: RefundDeps,
  provider: PaymentProvider,
  r: OpenRefund,
  kind: string,
): Promise<Outcome> {
  if (kind === "insufficient_balance") return toAwaitingFloat(deps, r);
  if (kind === "already_refunded" && provider.findRefund) {
    // the provider says the payment is already refunded: if that refund is ours (a lost answer), adopt it; otherwise finance has to look
    const found = await provider.findRefund({
      providerPaymentId: r.provider_payment_id,
      receipt: r.wire_key ?? "",
      korzaRefundId: r.refund_id,
    });
    if (found) return adoptFound(deps, provider, r, found);
  }
  if (kind === "already_refunded" || kind === "not_refundable") return toManual(deps, r, kind);
  throw new Error("action failed without a known reason");
}

async function executeWithProvider(
  deps: RefundDeps,
  provider: PaymentProvider,
  r: OpenRefund,
): Promise<Outcome> {
  if (r.provider_disabled) return toManual(deps, r, "provider_disabled");
  if (!r.action_key || !r.wire_key || !r.wire_kind)
    throw new Error("refund feed lacks the action key or wire key");
  if (!r.provider_payment_id) throw new Error("refund has no captured provider payment");

  // an earlier pass already finished or failed this call: replay its result, never call again
  if (r.action_status === "done" && r.action_provider_id)
    return adopt(deps, provider, r, r.action_provider_id, null);
  if (r.action_status === "failed") return refuse(deps, provider, r, r.action_result_code ?? "");

  if (r.action_status === "intended" || r.action_status === "unknown") {
    if ((r.action_age_seconds ?? 0) < RECHECK_AFTER_SECONDS) return "pending"; // maybe still running
    if (provider.findRefund) {
      const found = await provider.findRefund({
        providerPaymentId: r.provider_payment_id,
        receipt: r.wire_key,
        korzaRefundId: r.refund_id,
      });
      if (found) return adoptFound(deps, provider, r, found);
    }
  }

  // Route (slice S5): reverse the seller's share of the held transfer first and wait until it is confirmed; the refund is sent only after that.
  // A real provider only; a reversal that is not final yet leaves the refund open for the next pass (nothing was sent, no action row exists yet).
  if (
    (await prepareRefund(
      provider,
      { refundId: r.refund_id, shipmentId: r.shipment_id ?? null },
      { db: deps.db, log: deps.logger },
    )) === "wait"
  )
    return "pending";

  // intend first, in its own statement: the row exists before the provider can possibly have acted
  await deps.db.query(`select payments.provider_action_intend($1, $2, $3)`, [
    r.action_key,
    r.wire_kind,
    r.provider,
  ]);
  let created: { paRefundId: string } & ProviderRefundStatus;
  try {
    created = await refundWithReversal(provider, refundInput(r), {
      refundId: r.refund_id,
      shipmentId: r.shipment_id ?? null,
    });
  } catch (err) {
    if (err instanceof ProviderRefundError) {
      await resolveAction(deps, r, "failed", null, err.kind);
      return refuse(deps, provider, r, err.kind);
    }
    // unknown outcome (timeout, 5xx, a network error): the next pass fetches before it does anything else
    await resolveAction(deps, r, "unknown", null, null).catch(() => undefined);
    throw err;
  }
  await resolveAction(deps, r, "done", created.paRefundId, created.status);
  return adopt(deps, provider, r, created.paRefundId, created);
}

async function executeOne(deps: RefundDeps, r: OpenRefund): Promise<Outcome> {
  const provider = deps.providers.get(r.provider);
  if (!provider) throw new Error("unknown_provider");
  if (r.status === "pending" && r.pa_refund_id) {
    return applyOutcome(
      deps.db,
      r,
      r.pa_refund_id,
      await provider.fetchRefundStatus(r.pa_refund_id),
    );
  }
  if (provider.name !== "mock") return executeWithProvider(deps, provider, r);

  // the dev mock: deterministic ids, no action row
  const created = await refundWithReversal(provider, refundInput(r), {
    refundId: r.refund_id,
    shipmentId: r.shipment_id ?? null,
  });
  await deps.db.query(`select api.mark_refund_pending($1::uuid, $2)`, [
    r.refund_id,
    created.paRefundId,
  ]);
  if (created.status !== "pending") return applyOutcome(deps.db, r, created.paRefundId, created);
  return "pending"; // polled on the next pass (or settled by the webhook)
}

/** Duplicate payments (a second payment on a paid intent) get their own refund (plan G3). One failing never stops the rest. */
async function requestDuplicateRefunds(
  deps: RefundDeps,
  summary: RefundPassSummary,
): Promise<void> {
  let list: Array<{ attempt_id: string }> = [];
  try {
    const { rows } = await deps.db.query(`select api.duplicate_refund_candidates($1::int) as r`, [
      LIMIT,
    ]);
    list = ((rows[0] as { r?: unknown } | undefined)?.r ?? []) as Array<{ attempt_id: string }>;
  } catch (err) {
    deps.logger.error(
      { error_class: err instanceof Error ? err.constructor.name : typeof err },
      "refund executor: duplicate payment list failed",
    );
    return;
  }
  for (const c of list) {
    try {
      await deps.db.query(`select api.request_duplicate_refund($1::uuid)`, [c.attempt_id]);
      summary.duplicates += 1;
    } catch (err) {
      summary.errors += 1;
      deps.logger.error(
        {
          attempt_id: c.attempt_id,
          error_class: err instanceof Error ? err.constructor.name : typeof err,
          reason: err instanceof Error ? err.message.slice(0, 200) : undefined,
        },
        "refund executor: duplicate payment refund not requested",
      );
    }
  }
}

/** One pass over the open refunds. Throws only if the list itself cannot be read. */
export async function executeRefundsOnce(deps: RefundDeps): Promise<RefundPassSummary> {
  const summary: RefundPassSummary = {
    checked: 0,
    processed: 0,
    failed: 0,
    pending: 0,
    held: 0,
    duplicates: 0,
    errors: 0,
  };
  await requestDuplicateRefunds(deps, summary);
  const { rows } = await deps.db.query(`select api.refund_work_list($1::int) as r`, [LIMIT]);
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
  if (summary.checked > 0 || summary.duplicates > 0)
    deps.logger.info({ ...summary }, "refund executor: pass done");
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
