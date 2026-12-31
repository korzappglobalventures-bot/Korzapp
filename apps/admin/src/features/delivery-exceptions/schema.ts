// api.admin_delivery_exceptions_queue / admin_delivery_exception_detail (migration 0106, DBSCHEMA C-110).
// kind is the desk's own two real conditions, not a shipment status: 'delivery_failed' (a SELF shipment the
// seller reported failed) and 'code_locked' (a SELF or PICKUP shipment whose delivery/pickup code is locked
// after too many wrong attempts). HYPERLOCAL/COURIER and a PICKUP "never collected" case are not in this
// queue: the schema has no failure/expiry state for them yet (see the migration's own header comment).
import { z } from "zod";

export const EXCEPTION_KINDS = ["delivery_failed", "code_locked"] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];

export const EXCEPTION_ACTIONS = ["retry", "unlock_code"] as const;
export type ExceptionAction = (typeof EXCEPTION_ACTIONS)[number];

// Why a reported delivery_failed row happened (migration 0291): the seller's own classification, distinct
// from the 'kind' above (which names the EXCEPTION TYPE, delivery_failed vs code_locked). 'tried_rejected' is
// the doorstep-trial case (the customer tried the item at the door and did not keep it); null on an older row
// or a code_locked row.
export const FAILURE_REASON_KINDS = [
  "customer_unavailable",
  "wrong_address",
  "tried_rejected",
  "other",
] as const;
export type FailureReasonKind = (typeof FAILURE_REASON_KINDS)[number];

export const queueItemSchema = z.object({
  shipment_id: z.string(),
  order_id: z.string(),
  order_no: z.string().nullish(),
  seller_id: z.string(),
  seller_name: z.string().nullish(),
  delivery_mode: z.enum(["SELF", "PICKUP"]),
  status: z.string(),
  kind: z.enum(EXCEPTION_KINDS),
  opened_at: z.string(),
  reason: z.string().nullish(),
  failure_reason_kind: z.enum(FAILURE_REASON_KINDS).nullish(),
  retry_count: z.number(),
  otp_attempts: z.number().nullish(),
  otp_max_attempts: z.number().nullish(),
  locked_until: z.string().nullish(),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const queueCursorSchema = z.object({ opened_at: z.string(), shipment_id: z.string() });
export type QueueCursor = z.infer<typeof queueCursorSchema>;

export const queueSchema = z.object({
  items: z.array(queueItemSchema),
  next: queueCursorSchema.nullish().transform((v) => v ?? null),
});
export type Queue = z.infer<typeof queueSchema>;

export const codeSchema = z.object({
  kind: z.enum(["delivery_otp", "pickup_code"]),
  attempts: z.number(),
  max_attempts: z.number(),
  locked_until: z.string().nullish(),
  verified_at: z.string().nullish(),
});
export type Code = z.infer<typeof codeSchema>;

export const proofSchema = z.object({
  method: z.enum(["otp", "photo", "otp_photo"]),
  gps_recorded: z.boolean(),
  gps_accuracy_m: z.number().nullish(),
  has_photo: z.boolean(),
  handed_to: z.string().nullish(),
  captured_at: z.string(),
  received_at: z.string(),
  radius_check: z.enum(["within", "outside", "no_dropoff", "no_gps", "not_configured"]).nullish(),
  distance_to_dropoff_m: z.number().nullish(),
});
export type Proof = z.infer<typeof proofSchema>;

export const timelineEntrySchema = z.object({
  from: z.string().nullish(),
  to: z.string(),
  at: z.string(),
  actor_role: z.string().nullish(),
  reason: z.string().nullish(),
  reason_kind: z.enum(FAILURE_REASON_KINDS).nullish(),
});
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;

export const detailSchema = z.object({
  shipment_id: z.string(),
  order_id: z.string(),
  order_no: z.string().nullish(),
  seller_id: z.string(),
  seller_name: z.string().nullish(),
  delivery_mode: z.enum(["SELF", "PICKUP"]),
  status: z.string(),
  code: codeSchema.nullish(),
  proof: proofSchema.nullish(),
  timeline: z.array(timelineEntrySchema),
  next: z.array(z.enum(EXCEPTION_ACTIONS)),
});
export type Detail = z.infer<typeof detailSchema>;
