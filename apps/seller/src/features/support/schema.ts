import { z } from "zod";

export const TICKET_CATEGORIES = [
  "order",
  "delivery",
  "payment_refund",
  "product",
  "account",
  "other",
] as const;

/** api.list_my_tickets and api.get_ticket for a non-staff caller (migration 0076): no priority, assignee or internal notes. */
export const ticketSchema = z.object({
  id: z.string(),
  ticket_no: z.string(),
  category: z.string(),
  subject: z.string(),
  status: z.string(),
  order_id: z.string().nullish(),
  order_no: z.string().nullish(),
  created_at: z.string(),
});
const cursor = z.object({ created_at: z.string(), id: z.string() });
export const ticketsPageSchema = z.object({
  items: z.array(ticketSchema),
  next: cursor.nullable(),
});

export const messageSchema = z.object({
  id: z.number(),
  author_type: z.string(),
  body: z.string(),
  created_at: z.string(),
  mine: z.boolean().nullish(),
});
export const threadSchema = z.object({
  ticket: ticketSchema,
  messages: z.array(messageSchema),
  messages_next: z.number().nullish(),
});
export const createdSchema = z.object({ id: z.string(), ticket_no: z.string() });

export type Ticket = z.infer<typeof ticketSchema>;
export type TicketsPage = z.infer<typeof ticketsPageSchema>;
export type TicketCursor = z.infer<typeof cursor>;
export type TicketMessage = z.infer<typeof messageSchema>;
export type Thread = z.infer<typeof threadSchema>;

/** api.ticket_attachments (0226): one entry per picture, with the object name in the private bucket. */
export const picturesSchema = z.array(
  z.object({ message_id: z.number(), media_id: z.string(), path: z.string() }),
);
