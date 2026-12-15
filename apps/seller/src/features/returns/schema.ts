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

export type ReturnRow = z.infer<typeof returnRowSchema>;
export type ReturnsPage = z.infer<typeof returnsPageSchema>;
export type ReturnDetail = z.infer<typeof returnDetailSchema>;
export type ReturnAnswer = z.infer<typeof returnAnswerSchema>;
export type AcceptMode = "pickup" | "dropoff";
