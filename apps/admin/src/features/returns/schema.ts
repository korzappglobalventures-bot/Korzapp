import { z } from "zod";

/** api.admin_returns_queue (migration 0121, C-125): no phone, no address, no price. */
export const returnItemSchema = z.object({
  return_id: z.string(),
  short_code: z.string(),
  status: z.string(),
  group: z.string(),
  created_at: z.string(),
  order_no: z.string(),
  seller_name: z.string().nullable(),
  item_count: z.number(),
  has_fault: z.boolean(),
  rejected_fault: z.boolean(),
  /** Migration 0135: true only when a refund timer is configured, its due time has passed and the refund is not processed. */
  refund_overdue: z.boolean().default(false),
  refund_due_at: z.string().nullish(),
});
export type ReturnItem = z.infer<typeof returnItemSchema>;

export const returnsCursorSchema = z.object({ at: z.string(), id: z.string() });
export type ReturnsCursor = z.infer<typeof returnsCursorSchema>;

export const returnsPageSchema = z.object({
  items: z.array(returnItemSchema),
  /** Count per group over all requests; a group with none is missing. */
  counts: z.record(z.string(), z.number()),
  /** Migration 0135: null when no refund timer is configured (the filter is then hidden). */
  overdue_count: z.number().nullable().default(null),
  next: returnsCursorSchema.nullable(),
});
export type ReturnsPage = z.infer<typeof returnsPageSchema>;

const lineSchema = z.object({
  order_item_id: z.string(),
  title: z.string(),
  qty: z.number(),
  reason_code: z.string(),
  reason_kind: z.string(),
  reason: z.object({ en: z.string().nullable(), hi: z.string().nullable() }).nullable(),
});

const eventSchema = z.object({
  at: z.string(),
  status: z.string(),
  by: z.string(),
  /** Staff-only reasons are included for this desk. */
  reason: z.string().nullable(),
});

/** Migration 0132 (C-126): when and how the item was handed over. `gps` only says whether a position was recorded. */
const pickupSchema = z.object({
  at: z.string(),
  kind: z.enum(["code", "staff_override"]),
  gps: z.boolean(),
});

const qcSchema = z.object({
  outcome: z.string(),
  notes: z.string().nullish(),
  at: z.string(),
  restocked: z.number(),
});

/** `state` is none (no refund row yet) or the payments.refund status. */
const refundSchema = z.object({
  state: z.string(),
  amount_paise: z.number().nullish(),
  due_at: z.string().nullish(),
  trigger: z.string().nullish(),
  processed_at: z.string().nullish(),
});

/** Migration 0134 (C-138): the one staff decision on a return whose item failed the check. `cost_bearer` is null for a denial. */
export const claimSchema = z.object({
  decision: z.enum(["refund", "deny"]),
  cost_bearer: z.enum(["seller", "platform"]).nullish(),
  reason: z.string(),
  at: z.string(),
});
export type Claim = z.infer<typeof claimSchema>;

/** api.admin_return_detail: the customer phone arrives masked; photos are storage paths, opened through a short-lived signed link. */
export const returnDetailSchema = z.object({
  return_id: z.string(),
  short_code: z.string(),
  status: z.string(),
  group: z.string(),
  created_at: z.string(),
  order_no: z.string(),
  payment_method: z.string().nullable(),
  shipment_status: z.string().nullable(),
  delivery_mode: z.string().nullable(),
  delivered_at: z.string().nullable(),
  seller_name: z.string().nullable(),
  customer_name: z.string().nullable(),
  customer_phone_masked: z.string().nullable(),
  customer_choice: z.string().nullable(),
  pickup_by: z.string().nullable(),
  customer_note: z.string().nullable(),
  window_ends_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  can_decide: z.boolean(),
  can_mark_picked_up: z.boolean().default(false),
  can_retry_refund: z.boolean().default(false),
  can_decide_claim: z.boolean().default(false),
  claim: claimSchema.nullish(),
  pickup: pickupSchema.nullish(),
  qc: qcSchema.nullish(),
  refund: refundSchema.nullish(),
  lines: z.array(lineSchema),
  events: z.array(eventSchema),
  photos: z.array(z.string()),
});
export type ReturnDetail = z.infer<typeof returnDetailSchema>;

/** api.admin_return_retry_refund: a refund row, or `manual_required` for a cash order (nothing is invented for cash). */
export const retryRefundSchema = z.union([
  z.object({ manual_required: z.literal(true) }),
  z.object({
    refund_id: z.string().nullish(),
    amount_paise: z.number().nullish(),
    duplicate: z.boolean().nullish(),
  }),
]);
export type RetryRefundResult = { manualRequired: boolean };

export function parseRetryRefund(data: unknown): RetryRefundResult {
  const parsed = retryRefundSchema.parse(data);
  return { manualRequired: "manual_required" in parsed && parsed.manual_required === true };
}

/** api.admin_return_seller_options (migration 0209): the shops that have return requests. */
export const sellerOptionsSchema = z.array(
  z.object({ seller_id: z.string(), display_name: z.string() }),
);
export type SellerOption = z.infer<typeof sellerOptionsSchema>[number];
