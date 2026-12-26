import { z } from "zod";

/** The kinds the server writes (migration 0070). An unknown kind from a newer server still parses and shows a generic line. */
export const NOTIFICATION_KINDS = [
  "order_new",
  "order_update",
  "product_approved",
  "product_rejected",
  "product_in_review",
  "kyc_approved",
  "kyc_rejected",
  "kyc_info_needed",
  "account_alert",
  "review_new",
  "maker_verified",
  "maker_rejected",
  "maker_revoked",
  "return_new",
  "return_update",
  "commission_change",
  "commission_request_decided",
  "coupon_decided",
  "low_stock",
  "auto_paused",
  "product_taken_down",
  "product_marked_duplicate",
] as const;

export const notificationSchema = z.object({
  id: z.string(),
  kind: z.string(),
  entity_type: z.enum(["shipment", "product", "seller", "return"]),
  entity_id: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
  created_at: z.string(),
  read: z.boolean(),
});

export const notificationCursorSchema = z.object({ created_at: z.string(), id: z.string() });

/** api.my_notifications. Params carry an order number, a status or a moderator's reason, never a customer's details. */
export const notificationsPageSchema = z.object({
  items: z.array(notificationSchema),
  next: notificationCursorSchema.nullable(),
  unread_count: z.number(),
});

export type SellerNotification = z.infer<typeof notificationSchema>;
export type NotificationCursor = z.infer<typeof notificationCursorSchema>;
export type NotificationsPage = z.infer<typeof notificationsPageSchema>;
