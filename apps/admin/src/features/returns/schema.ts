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
});
export type ReturnItem = z.infer<typeof returnItemSchema>;

export const returnsCursorSchema = z.object({ at: z.string(), id: z.string() });
export type ReturnsCursor = z.infer<typeof returnsCursorSchema>;

export const returnsPageSchema = z.object({
  items: z.array(returnItemSchema),
  /** Count per group over all requests; a group with none is missing. */
  counts: z.record(z.string(), z.number()),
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
  lines: z.array(lineSchema),
  events: z.array(eventSchema),
  photos: z.array(z.string()),
});
export type ReturnDetail = z.infer<typeof returnDetailSchema>;
