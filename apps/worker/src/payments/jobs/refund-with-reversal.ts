// The one place a refund reaches the provider (docs/RAZORPAY-PLAN.md B6 items 11 and 13, G2, J "S3" and "S5").
//
// Every refund of a captured payment, whoever asked for it (cancel, seller reject, late capture, return, delivery failed, RTO), is a row that
// api.request_refund wrote and the refund executor sends, so this is the choke point the plan calls refund_with_reversal(shipment):
//   1. prepareRefund   reverses the seller's share of the held transfer(s) and WAITS until each reversal is confirmed (or known impossible);
//   2. refundWithReversal  then creates the provider refund (idempotent on the wire key).
// If the refund then fails for good, the compensation (a held transfer restored by a direct transfer) is the poller's transfers handler
// (transfers/transfers.ts observePass), driven by the database, so it survives a crash of this process.
// The reversal is never skipped silently: "impossible" (the linked account cannot cover it) is recorded on the transfer, raised as a critical event
// and listed on the finance desk, and the customer is still refunded from Korza's balance (plan G2).
import type { CreateRefundInput, PaymentProvider } from "../adapters/provider.js";
import { reverseForRefund } from "../transfers/transfers.js";
import type { Db, Log } from "../types.js";

export interface RefundContext {
  refundId: string;
  /** The shipment the refund belongs to, when it has one (null for a whole-order or duplicate-payment refund). */
  shipmentId: string | null;
}

export interface ReversalDeps {
  db: Db;
  log: Log;
}

/** "go": send the refund now. "wait": a reversal is not final yet; do nothing this pass (the executor looks again next pass). */
export async function prepareRefund(
  provider: PaymentProvider,
  ctx: RefundContext,
  deps: ReversalDeps,
): Promise<"go" | "wait"> {
  // the mock has no transfers; a real provider without Route support has none either
  if (provider.name === "mock" || !provider.transfers) return "go";
  const phase = await reverseForRefund({ db: deps.db, provider, log: deps.log }, ctx.refundId);
  return phase === "wait" ? "wait" : "go";
}

export function refundWithReversal(
  provider: PaymentProvider,
  input: CreateRefundInput,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the reversal half is prepareRefund, run by the executor before the action row exists
  _ctx: RefundContext,
): ReturnType<PaymentProvider["createRefund"]> {
  return provider.createRefund(input);
}
