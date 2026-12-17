// Route transfers in the worker (docs/RAZORPAY-PLAN.md S5, migrations 0199 and 0200). This is the only code that talks to the provider about a transfer;
// the database (api.transfer_*) decides everything and records every step BEFORE and AFTER a provider call, so a crash at any point resumes
// without a second action:
//   RELEASE   begin (db re-checks the whole gate, writes the action row and the pending ledger entry) -> PATCH on_hold=false (a set, repeat-safe) -> result
//   REVERSAL  fetch (amount_reversed A0) -> send (db records A0, 'sent') -> POST reversal -> fetch -> result from the OBSERVED amount. The POST is NOT
//             idempotent at the provider, so it is repeated only after a fresh fetch shows the amount unchanged and 120 seconds have passed (db rule).
//   OBSERVE   fetch -> api.transfer_apply_observation (forward-only; a held transfer the provider shows moved goes to the converse guard, never reversed)
//   RESTORE   a confirmed reversal whose refund failed gets a new held transfer through a direct transfer (X-Transfer-Idempotency)
// Nothing here logs a body, a key or an account id; log lines carry our own ids and error classes only.
import {
  type PaymentProvider,
  type ProviderTransfer,
  type TransferOps,
  ProviderTransferError,
} from "../adapters/provider.js";
import { RazorpayApiError } from "../adapters/razorpay-http.js";
import type { Db, Log } from "../types.js";

export interface TransferDeps {
  db: Db;
  provider: PaymentProvider;
  log: Log;
}

type Row = Record<string, unknown>;

async function call(db: Db, sql: string, params: unknown[]): Promise<Row> {
  const r = await db.query(sql, params);
  return ((r.rows[0] as { r?: Row } | undefined)?.r ?? {}) as Row;
}

function ops(provider: PaymentProvider): TransferOps | null {
  return provider.transfers ?? null;
}

const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

function toObservation(t: ProviderTransfer): Record<string, unknown> {
  return {
    status: t.status,
    settlement_status: t.settlementStatus,
    on_hold: t.onHold,
    amount: String(t.amountPaise),
    amount_reversed: String(t.amountReversedPaise),
    recipient: t.recipient,
    recipient_settlement_id: t.recipientSettlementId,
    pa_transfer_id: t.paTransferId,
  };
}

/** Outcome of one reversal attempt. "wait": the refund must not be sent yet. "final": confirmed or impossible (the refund goes on). */
export type ReversalOutcome = "confirmed" | "impossible" | "wait";

/**
 * One reversal, from its row to a final state, resumable at every step. `reversalId` is the id of payments.transfer_reversal (also the action id
 * trfrev:{id}). Returns "wait" when the database says it is not the time to send (another reversal in flight, a transfer not yet observed, recent send).
 */
export async function runReversal(
  deps: TransferDeps,
  r: { reversalId: string; paTransferId: string; amountPaise: number },
): Promise<ReversalOutcome> {
  const o = ops(deps.provider);
  if (!o) return "wait";
  const before = await o.fetchTransfer(r.paTransferId);
  if (!before) {
    deps.log.warn(
      { reversal_id: r.reversalId },
      "transfer reversal: the provider does not know this transfer",
    );
    return "wait";
  }
  const sent = await call(deps.db, `select api.transfer_reversal_send($1::uuid, $2::bigint) as r`, [
    r.reversalId,
    String(before.amountReversedPaise),
  ]);
  if (sent["final"] === "confirmed") return "confirmed";
  if (sent["final"] === "impossible") return "impossible";
  if (sent["confirm"] === true) {
    // the call landed earlier and its confirmation was lost: the observed amount proves it
    const res = await call(
      deps.db,
      `select api.transfer_reversal_result($1::uuid, 'applied', $2::bigint, null, null) as r`,
      [r.reversalId, String(before.amountReversedPaise)],
    );
    return res["status"] === "confirmed" ? "confirmed" : "wait";
  }
  if (sent["send"] !== true) return "wait";

  let paReversalId: string | null = null;
  try {
    const out = await o.reverseTransfer(r.paTransferId, num(sent["amount_paise"] ?? r.amountPaise));
    paReversalId = out.paReversalId;
  } catch (err) {
    if (err instanceof ProviderTransferError) {
      // refused with a reason and the amount did not move: this reversal cannot be done (typically not enough balance at the linked account)
      const res = await call(
        deps.db,
        `select api.transfer_reversal_result($1::uuid, 'refused', null, null, $2) as r`,
        [r.reversalId, err.providerCode ?? err.kind],
      );
      deps.log.error(
        { reversal_id: r.reversalId, kind: err.kind },
        "transfer reversal refused by the provider",
      );
      return res["status"] === "impossible" ? "impossible" : "wait";
    }
    // timeout, 5xx, network: the outcome is UNKNOWN. Stay 'sent'; the next pass fetches first and re-sends only if the amount is unchanged.
    await call(
      deps.db,
      `select api.transfer_reversal_result($1::uuid, 'unknown', null, null, $2) as r`,
      [
        r.reversalId,
        err instanceof RazorpayApiError ? (err.code ?? `http_${err.status}`) : "error",
      ],
    ).catch(() => undefined);
    deps.log.warn(
      { reversal_id: r.reversalId },
      "transfer reversal: unknown outcome, will fetch first",
    );
    return "wait";
  }
  let observed: number | null = null;
  try {
    observed = (await o.fetchTransfer(r.paTransferId))?.amountReversedPaise ?? null;
  } catch {
    observed = null; // the POST answered success; the database falls back to before + amount
  }
  const res = await call(
    deps.db,
    `select api.transfer_reversal_result($1::uuid, 'applied', $2::bigint, $3, null) as r`,
    [r.reversalId, observed === null ? null : String(observed), paReversalId],
  );
  return res["status"] === "confirmed" ? "confirmed" : "wait";
}

export type ReversalPhase = "none" | "ready" | "wait";

/**
 * refund_with_reversal, the reversal half (plan B6 item 11): plan the reversals of this refund, run each, and say whether the refund may be sent.
 *   none  - nothing of the seller's is reversed for this refund (no transfer, goodwill, claim): send the refund
 *   ready - every reversal is confirmed or impossible: send the refund (an impossible one is a finance item, never a silent skip)
 *   wait  - at least one reversal is not final yet, or a transfer is not observed yet: do NOT send the refund this pass
 */
export async function reverseForRefund(
  deps: TransferDeps,
  refundId: string,
): Promise<ReversalPhase> {
  if (!ops(deps.provider)) return "none";
  const plan = await call(deps.db, `select api.refund_reversal_prepare($1::uuid) as r`, [refundId]);
  if (typeof plan["blocked"] === "string") return "wait";
  const list = (Array.isArray(plan["reversals"]) ? plan["reversals"] : []) as Row[];
  if (list.length === 0) return "none";
  let wait = false;
  for (const x of list) {
    const status = String(x["status"]);
    if (status === "confirmed" || status === "impossible") continue;
    if (status === "failed") continue;
    const paTransferId = str(x["pa_transfer_id"]);
    const reversalId = str(x["reversal_id"]);
    if (!paTransferId || !reversalId) {
      wait = true;
      continue;
    }
    try {
      const out = await runReversal(deps, {
        reversalId,
        paTransferId,
        amountPaise: num(x["amount_paise"]),
      });
      if (out === "wait") wait = true;
    } catch (err) {
      wait = true;
      deps.log.error(
        { refund_id: refundId, reversal_id: reversalId, error: (err as Error).name },
        "transfer reversal pass failed; the refund waits",
      );
    }
  }
  return wait ? "wait" : "ready";
}

// ------------------------------------------------------------------------------------------------------------------------------------------------
// release
// ------------------------------------------------------------------------------------------------------------------------------------------------
export interface ReleaseSummary {
  checked: number;
  released: number;
  skipped: number;
  reversed: number;
  errors: number;
}

export async function releaseOne(
  deps: TransferDeps,
  transferId: string,
): Promise<"released" | "skipped" | "reversed" | "pending"> {
  const o = ops(deps.provider);
  if (!o) return "skipped";
  const b = await call(deps.db, `select api.transfer_release_begin($1::uuid) as r`, [transferId]);
  const action = String(b["action"] ?? "skip");
  if (action === "skip") return "skipped";
  const pa = str(b["pa_transfer_id"]);

  if (action === "reverse_first") {
    if (!pa) return "skipped";
    const out = await runReversal(deps, {
      reversalId: String(b["reversal_id"]),
      paTransferId: pa,
      amountPaise: num(b["amount_paise"]),
    });
    return out === "wait" ? "pending" : "reversed"; // the release itself starts again on the next pass, with the new amounts
  }

  if (action === "topup") {
    try {
      const t = await o.createDirectTransfer({
        linkedAccountId: String(b["account"]),
        amountPaise: num(b["amount_paise"]),
        wireKey: String(b["wire_key"]),
        notes: { korza_transfer_id: transferId, korza_purpose: "platform_funded_top_up" },
        onHold: false,
      });
      await call(deps.db, `select api.transfer_topup_result($1::uuid, 'done', $2, null) as r`, [
        transferId,
        t.paTransferId,
      ]);
      return "pending";
    } catch (err) {
      const refused = err instanceof ProviderTransferError;
      await call(deps.db, `select api.transfer_topup_result($1::uuid, $2, null, $3) as r`, [
        transferId,
        refused ? "failed" : "unknown",
        refused
          ? (err as ProviderTransferError).kind
          : err instanceof RazorpayApiError
            ? (err.code ?? `http_${err.status}`)
            : "error",
      ]);
      throw err;
    }
  }

  // action === 'patch'
  if (!pa) return "skipped";
  try {
    if (b["resume"] === true) {
      // a crash or an unknown outcome: look first; if the provider already shows the hold lifted, nothing is sent
      const cur = await o.fetchTransfer(pa);
      if (cur && cur.onHold === false) {
        await call(
          deps.db,
          `select api.transfer_release_result($1::uuid, 'done', 'already_released') as r`,
          [transferId],
        );
        return "released";
      }
    }
    await o.setTransferHold(pa, false);
  } catch (err) {
    const hard =
      err instanceof RazorpayApiError &&
      err.status >= 400 &&
      err.status < 500 &&
      err.status !== 429;
    await call(deps.db, `select api.transfer_release_result($1::uuid, $2, $3) as r`, [
      transferId,
      hard ? "failed" : "unknown",
      err instanceof RazorpayApiError ? (err.code ?? `http_${err.status}`) : "error",
    ]);
    throw err;
  }
  await call(deps.db, `select api.transfer_release_result($1::uuid, 'done', null) as r`, [
    transferId,
  ]);
  return "released";
}

export async function releasePass(deps: TransferDeps, limit = 50): Promise<ReleaseSummary> {
  const s: ReleaseSummary = { checked: 0, released: 0, skipped: 0, reversed: 0, errors: 0 };
  if (!ops(deps.provider)) return s;
  const r = await deps.db.query(`select api.transfer_release_candidates($1::int) as r`, [limit]);
  const list = ((r.rows[0] as { r?: unknown[] } | undefined)?.r ?? []) as Row[];
  for (const c of list) {
    s.checked++;
    const id = String(c["transfer_id"]);
    try {
      const out = await releaseOne(deps, id);
      if (out === "released") s.released++;
      else if (out === "reversed") s.reversed++;
      else s.skipped++;
    } catch (err) {
      s.errors++;
      deps.log.error(
        { transfer_id: id, error: (err as Error).name },
        "transfer release failed; left for the next pass",
      );
    }
  }
  return s;
}

// ------------------------------------------------------------------------------------------------------------------------------------------------
// observation, reversal resume, restore (the poller's "transfers" handler)
// ------------------------------------------------------------------------------------------------------------------------------------------------
export interface ObserveSummary {
  checked: number;
  learned: number;
  resumed: number;
  restored: number;
  errors: number;
}

export async function observePass(deps: TransferDeps, limit = 50): Promise<ObserveSummary> {
  const s: ObserveSummary = { checked: 0, learned: 0, resumed: 0, restored: 0, errors: 0 };
  const o = ops(deps.provider);
  if (!o) return s;

  const list =
    (
      (await deps.db.query(`select api.transfer_poll_list($1::int) as r`, [limit])).rows[0] as
        { r?: unknown[] } | undefined
    )?.r ?? [];
  // 1. planned transfers whose payment is captured: learn their provider ids from the payment (matched by notes.korza_transfer_id)
  const byPayment = new Map<string, Row[]>();
  for (const x of list as Row[]) {
    if (x["state"] === "planned" && str(x["pa_payment_id"])) {
      const k = String(x["pa_payment_id"]);
      byPayment.set(k, [...(byPayment.get(k) ?? []), x]);
    }
  }
  for (const [paymentId, rows] of byPayment) {
    try {
      const found = await o.listPaymentTransfers(paymentId);
      for (const row of rows) {
        s.checked++;
        const hit = found.find((t) => t.notes["korza_transfer_id"] === String(row["transfer_id"]));
        if (!hit) continue; // not visible yet: the next pass looks again
        await call(deps.db, `select api.transfer_apply_observation($1::uuid, $2::jsonb) as r`, [
          String(row["transfer_id"]),
          JSON.stringify(toObservation(hit)),
        ]);
        s.learned++;
      }
    } catch (err) {
      s.errors++;
      deps.log.error({ error: (err as Error).name }, "transfer observation (payment) failed");
    }
  }
  // 2. known transfers: forward-only observation (settlement status, amount reversed, the converse guard)
  for (const x of list as Row[]) {
    const pa = str(x["pa_transfer_id"]);
    if (!pa || x["state"] === "planned") continue;
    s.checked++;
    try {
      const t = await o.fetchTransfer(pa);
      if (!t) continue;
      await call(deps.db, `select api.transfer_apply_observation($1::uuid, $2::jsonb) as r`, [
        String(x["transfer_id"]),
        JSON.stringify(toObservation(t)),
      ]);
    } catch (err) {
      s.errors++;
      deps.log.error(
        { transfer_id: String(x["transfer_id"]), error: (err as Error).name },
        "transfer observation failed",
      );
    }
  }
  // 3. reversals still open (a refund waiting on one is resumed by the refund executor; a release_excess one only here)
  const open =
    (
      (await deps.db.query(`select api.transfer_reversal_list($1::int) as r`, [limit])).rows[0] as
        { r?: unknown[] } | undefined
    )?.r ?? [];
  for (const x of open as Row[]) {
    const pa = str(x["pa_transfer_id"]);
    const id = str(x["reversal_id"]);
    if (!pa || !id) continue;
    try {
      await runReversal(deps, {
        reversalId: id,
        paTransferId: pa,
        amountPaise: num(x["amount_paise"]),
      });
      s.resumed++;
    } catch (err) {
      s.errors++;
      deps.log.error(
        { reversal_id: id, error: (err as Error).name },
        "transfer reversal resume failed",
      );
    }
  }
  // 4. compensation: a confirmed reversal whose refund failed gets a new held transfer
  const cands =
    (
      (await deps.db.query(`select api.transfer_restore_candidates(20) as r`)).rows[0] as
        { r?: unknown[] } | undefined
    )?.r ?? [];
  for (const c of cands as Row[]) {
    const rid = String(c["reversal_id"]);
    try {
      const b = await call(deps.db, `select api.transfer_restore_begin($1::uuid) as r`, [rid]);
      if (b["state"] !== "planned") continue;
      const t = await o.createDirectTransfer({
        linkedAccountId: String(b["account"]),
        amountPaise: num(b["amount_paise"]),
        wireKey: String(b["wire_key"]),
        notes: {
          korza_transfer_id: String(b["transfer_id"]),
          korza_purpose: "restore_after_failed_refund",
        },
        onHold: true,
      });
      await call(deps.db, `select api.transfer_restore_result($1::uuid, 'done', $2, null) as r`, [
        String(b["transfer_id"]),
        t.paTransferId,
      ]);
      s.restored++;
    } catch (err) {
      s.errors++;
      deps.log.error({ reversal_id: rid, error: (err as Error).name }, "transfer restore failed");
    }
  }
  return s;
}
