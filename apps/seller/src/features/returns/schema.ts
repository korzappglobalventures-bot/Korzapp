import { z } from "zod";

export const RETURN_GROUPS = ["needs_answer", "in_progress", "rejected", "closed"] as const;
export type ReturnGroup = (typeof RETURN_GROUPS)[number];

export const returnCursorSchema = z.object({ at: z.string(), id: z.string() });
export type ReturnCursor = z.infer<typeof returnCursorSchema>;

/** api.seller_returns (migration 0121). No price, no customer name, no phone. `counts` has a key only for groups that have rows. */
export const returnRowSchema = z.object({
  return_id: z.string(),
  short_code: z.string(),
  status: z.string(),
  group: z.string(),
  created_at: z.string(),
  customer_choice: z.string(),
  order_no: z.string().nullish(),
  item_count: z.number(),
  has_fault: z.boolean(),
});
export const returnsPageSchema = z.object({
  items: z.array(returnRowSchema),
  counts: z.record(z.string(), z.number()).default({}),
  next: returnCursorSchema.nullable(),
});

const reasonText = z.object({ en: z.string().nullish(), hi: z.string().nullish() });
export const returnLineSchema = z.object({
  order_item_id: z.string(),
  title: z.string(),
  qty: z.number(),
  reason_code: z.string(),
  reason_kind: z.string(),
  reason: reasonText.nullish(),
});
export const returnEventSchema = z.object({
  at: z.string(),
  status: z.string(),
  by: z.string(),
  reason: z.string().nullish(),
});
export const pickupAddressSchema = z.object({
  name: z.string().nullish(),
  line1: z.string().nullish(),
  line2: z.string().nullish(),
  landmark: z.string().nullish(),
  city: z.string().nullish(),
  pincode: z.string().nullish(),
});

/** api.seller_return_detail. `pickup_address` is present only while the status is pickup_scheduled. `photos` are object names in the private bucket return-evidence. */
export const returnDetailSchema = z.object({
  return_id: z.string(),
  short_code: z.string(),
  status: z.string(),
  group: z.string(),
  created_at: z.string(),
  order_no: z.string().nullish(),
  shipment_id: z.string(),
  customer_choice: z.string(),
  pickup_by: z.string().nullish(),
  customer_note: z.string().nullish(),
  window_ends_at: z.string().nullish(),
  decision_reason: z.string().nullish(),
  can_answer: z.boolean(),
  can_confirm_pickup: z.boolean().default(false),
  can_record_qc: z.boolean().default(false),
  /** Attempts left and the lock time. The code itself is never sent to the seller. */
  code: z
    .object({ attempts_left: z.number().nullish(), locked_until: z.string().nullish() })
    .nullish(),
  qc: z
    .object({
      outcome: z.string(),
      notes: z.string().nullish(),
      at: z.string().nullish(),
      restocked: z.number().nullish(),
    })
    .nullish(),
  /** The state only. The server sends no amount to the seller, and this schema would drop one. */
  refund: z.object({ state: z.string() }).nullish(),
  /** Migration 0134: the staff decision on a failed check, read only for the seller. `cost_bearer` is null for a denial. */
  claim: z
    .object({
      decision: z.string(),
      cost_bearer: z.string().nullish(),
      reason: z.string().nullish(),
      at: z.string().nullish(),
    })
    .nullish(),
  pickup_address: pickupAddressSchema.nullish(),
  lines: z.array(returnLineSchema),
  events: z.array(returnEventSchema),
  photos: z.array(z.string()),
});

/** The answer of accept and reject. `duplicate` is true when the same answer was already recorded. */
export const returnAnswerSchema = z.object({
  return_id: z.string(),
  status: z.string(),
  duplicate: z.boolean(),
});

/** api.seller_confirm_return_pickup: a wrong code is an answer, not an error. */
export const pickupAnswerSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), status: z.string(), duplicate: z.boolean().default(false) }),
  z.object({
    ok: z.literal(false),
    error: z.string(),
    attempts_left: z.number().nullish(),
    locked_until: z.string().nullish(),
  }),
]);
export const qcAnswerSchema = z.object({
  return_id: z.string().nullish(),
  status: z.string(),
  duplicate: z.boolean().default(false),
});
export type PickupAnswer = z.infer<typeof pickupAnswerSchema>;
export type QcAnswer = z.infer<typeof qcAnswerSchema>;
export interface GpsFix {
  lat: number;
  lng: number;
  accuracy_m: number;
}

export type ReturnRow = z.infer<typeof returnRowSchema>;
export type ReturnsPage = z.infer<typeof returnsPageSchema>;
export type ReturnDetail = z.infer<typeof returnDetailSchema>;
export type ReturnAnswer = z.infer<typeof returnAnswerSchema>;
export type AcceptMode = "pickup" | "dropoff";

export const riderPickupSchema = z.object({
  return_id: z.string(),
  attempts: z.number(),
  can_request: z.boolean(),
  pickup: z
    .object({
      status: z.string(),
      tracking_url: z.string().nullish(),
      rider_label: z.string().nullish(),
      failure_code: z.string().nullish(),
      can_cancel: z.boolean(),
      cancel_requested: z.boolean(),
    })
    .nullish(),
});
export type RiderPickup = z.infer<typeof riderPickupSchema>;
