import { z } from "zod";

export const TICKET_STATUSES = [
  "open",
  "pending_customer",
  "pending_seller",
  "pending_internal",
  "resolved",
  "closed",
] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const QUEUE_SCOPES = ["all", "mine", "unassigned"] as const;
/** newest = latest ticket first (default, 0310); priority = urgent first, then oldest first. */
export const QUEUE_SORTS = ["newest", "priority"] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export type QueueScope = (typeof QUEUE_SCOPES)[number];
export type QueueSort = (typeof QUEUE_SORTS)[number];

/** api.support_staff (migration 0086): who a ticket can be assigned to. The name is null when the profile has none. */
export const staffSchema = z.array(z.object({ id: z.string(), name: z.string().nullable() }));
export type StaffMember = z.infer<typeof staffSchema>[number];

/** api.support_queue and api.get_ticket for staff (migration 0076, support.ticket_item with p_staff = true). */
export const ticketSchema = z.object({
  id: z.string(),
  ticket_no: z.string(),
  category: z.string(),
  subject: z.string(),
  status: z.string(),
  order_id: z.string().nullish(),
  order_no: z.string().nullish(),
  created_at: z.string(),
  requester_id: z.string().nullish(),
  requester_type: z.string().nullish(),
  seller_id: z.string().nullish(),
  /** Queue rows only (migration 0210): the shop the ticket belongs to, or null when there is none or several. */
  seller_name: z.string().nullish(),
  priority: z.string(),
  assigned_to: z.string().nullish(),
  channel: z.string().nullish(),
  first_response_due_at: z.string().nullish(),
  first_response_status: z.string().nullish(),
  resolve_due_at: z.string().nullish(),
  resolve_status: z.string().nullish(),
  rank: z.number().nullish(),
});

export const queueCursorSchema = z.object({
  rank: z.number(),
  created_at: z.string(),
  id: z.string(),
});

export const queueSchema = z.object({
  items: z.array(ticketSchema),
  next: queueCursorSchema.nullable(),
});

export const messageSchema = z.object({
  id: z.number(),
  author_type: z.string(),
  body: z.string(),
  created_at: z.string(),
  mine: z.boolean().nullish(),
  author_id: z.string().nullish(),
  is_internal: z.boolean().nullish(),
});

export const threadSchema = z.object({
  ticket: ticketSchema,
  messages: z.array(messageSchema),
  messages_next: z.number().nullish(),
});

export type Ticket = z.infer<typeof ticketSchema>;
export type QueueCursor = z.infer<typeof queueCursorSchema>;
export type Queue = z.infer<typeof queueSchema>;
export type TicketMessage = z.infer<typeof messageSchema>;
export type Thread = z.infer<typeof threadSchema>;

/** api.support_seller_options (migration 0210): the shops that have tickets. */
export const sellerOptionsSchema = z.array(
  z.object({ seller_id: z.string(), display_name: z.string() }),
);
export type SellerOption = z.infer<typeof sellerOptionsSchema>[number];

/** api.ticket_attachments (0226): one entry per picture, with the object name in the private bucket. */
export const picturesSchema = z.array(
  z.object({ message_id: z.number(), media_id: z.string(), path: z.string() }),
);
