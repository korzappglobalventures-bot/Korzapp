// The one place a refund reaches the provider (docs/RAZORPAY-PLAN.md B6 items 11 and 13, G2, J "S3").
//
// Every refund of a captured payment, whoever asked for it (cancel, seller reject, late capture, return, delivery failed, RTO), is a row that
// api.request_refund wrote and this executor sends, so THIS is the choke point the plan calls refund_with_reversal(shipment). In slice S3 no transfers
// exist, so it only refunds. Slice S5 adds, before the createRefund call, "reverse the shipment's held transfer, wait until the reversal is confirmed,
// then refund" (and the compensation of B6 item 13) HERE, so no SQL caller and no caller of the executor changes.
import type { CreateRefundInput, PaymentProvider } from "../adapters/provider.js";

export interface RefundContext {
  refundId: string;
  /** The shipment the refund belongs to, when it has one (S5 reverses that shipment's transfer; null for a whole-order or duplicate-payment refund). */
  shipmentId: string | null;
}

export function refundWithReversal(
  provider: PaymentProvider,
  input: CreateRefundInput,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the context is what S5 reads; the stub ignores it on purpose
  _ctx: RefundContext,
): ReturnType<PaymentProvider["createRefund"]> {
  return provider.createRefund(input);
}
