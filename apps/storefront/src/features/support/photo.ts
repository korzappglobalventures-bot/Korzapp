// Ticket pictures (migration 0226): shrunk on the device to WebP (the same helper as return photos), then uploaded straight to the private
// `ticket-attachments` bucket under customers/{my user id}/tickets/{uuid}.webp. The file's uuid is what the reply carries. The browser
// client loads only when a picture is sent.
import { PhotoError, compressReturnPhoto } from "../returns/photo";

export const MAX_TICKET_PHOTOS = 3;
export { PhotoError };

export const ticketPhotoPath = (uid: string, fileUuid: string) =>
  `customers/${uid}/tickets/${fileUuid}.webp`;

/** Compresses and uploads one picture; returns its file uuid. `PhotoError.code` is one of photo_type, photo_decode, photo_too_large, photo_upload. */
export async function uploadTicketPhoto(file: File): Promise<string> {
  const blob = await compressReturnPhoto(file);
  const { createBrowserSupabase } = await import("../../lib/supabase/browser");
  const supabase = createBrowserSupabase();
  const { data } = await supabase.auth.getUser();
  const uid = data.user?.id;
  if (!uid) throw new PhotoError("photo_upload");
  const fileUuid = crypto.randomUUID();
  const { error } = await supabase.storage
    .from("ticket-attachments")
    .upload(ticketPhotoPath(uid, fileUuid), blob, { contentType: "image/webp", upsert: false });
  if (error) throw new PhotoError("photo_upload");
  return fileUuid;
}
