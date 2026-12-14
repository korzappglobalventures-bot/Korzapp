import { z } from "zod";

export const GRIEVANCE_STATUSES = [
  "received",
  "acknowledged",
  "investigating",
  "escalated",
  "resolved",
  "rejected",
] as const;
export const QUEUE_SCOPES = ["all", "overdue"] as const;

export type GrievanceStatus = (typeof GRIEVANCE_STATUSES)[number];
export type QueueScope = (typeof QUEUE_SCOPES)[number];

/** api.grievance_queue items (migration 0087): no name, contact or description. */
export const queueItemSchema = z.object({
  id: z.string(),
  grievance_no: z.string(),
  status: z.string(),
  version: z.number(),
  against_type: z.string(),
  source: z.string(),
  received_at: z.string(),
  acknowledged_at: z.string().nullish(),
  resolved_at: z.string().nullish(),
  acknowledge_due_at: z.string(),
  resolve_due_at: z.string(),
  ack_overdue: z.boolean(),
  resolve_overdue: z.boolean(),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const queueCursorSchema = z.object({ resolve_due_at: z.string(), id: z.string() });
export type QueueCursor = z.infer<typeof queueCursorSchema>;

export const queueSchema = z.object({
  items: z.array(queueItemSchema),
  next: queueCursorSchema.nullish().transform((v) => v ?? null),
});

/** api.grievance_detail: the full row, including the complainant's name and contact (P2; every open is audited). */
export const detailSchema = queueItemSchema.extend({
  complainant_name: z.string(),
  complainant_contact: z.string(),
  registered: z.boolean(),
  nch_reference: z.string().nullish(),
  seller_name: z.string().nullish(),
  order_no: z.string().nullish(),
  description: z.string(),
  copy_sent_at: z.string().nullish(),
  resolution: z.string().nullish(),
  handled_by: z.string().nullish(),
  next: z.array(z.object({ to: z.string(), requires_reason: z.boolean() })),
  trail: z.array(
    z.object({
      at: z.string(),
      actor_id: z.string().nullish(),
      from: z.string().nullish(),
      to: z.string().nullish(),
      reason: z.string().nullish(),
    }),
  ),
});
export type Detail = z.infer<typeof detailSchema>;

export type GrievanceAction = "acknowledge" | "investigate" | "resolve" | "reject" | "escalate";
export type Queue = z.infer<typeof queueSchema>;
