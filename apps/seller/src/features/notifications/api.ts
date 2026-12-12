import { supabase } from "../../lib/supabase";
import { notificationsPageSchema, type NotificationCursor, type NotificationsPage } from "./schema";

export class NotificationsApiError extends Error {}
export const NOTIFICATIONS_PAGE_SIZE = 20;

export async function fetchNotifications(
  after: NotificationCursor | null,
  unreadOnly: boolean,
): Promise<NotificationsPage> {
  const { data, error } = await supabase.schema("api").rpc("my_notifications", {
    p_limit: NOTIFICATIONS_PAGE_SIZE,
    p_after: after,
    p_unread_only: unreadOnly,
  });
  if (error) throw new NotificationsApiError(error.message);
  return notificationsPageSchema.parse(data);
}

/** Only the unread number, for the bell: a page of one. */
export async function fetchUnreadCount(): Promise<number> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("my_notifications", { p_limit: 1, p_after: null, p_unread_only: true });
  if (error) throw new NotificationsApiError(error.message);
  return notificationsPageSchema.parse(data).unread_count;
}

/** `ids` null marks every unread notification of the caller's shops. */
export async function markRead(ids: string[] | null): Promise<void> {
  const { error } = await supabase.schema("api").rpc("mark_notifications_read", { p_ids: ids });
  if (error) throw new NotificationsApiError(error.message);
}
