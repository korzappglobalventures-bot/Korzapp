// Return photos: shrink on the device to WebP, then upload straight to the private `return-evidence` bucket (migration 0121: image/webp
// only, 1 MiB at most, name customers/{my user id}/returns/{uuid}.webp). The browser client is loaded only when a photo is sent.
import { fitWithin, photoPath } from "./core";

export const RETURN_PHOTO_MAX_SIDE = 1600;
export const RETURN_PHOTO_MAX_BYTES = 1_048_576;
const QUALITIES = [0.8, 0.65, 0.5, 0.35] as const;

/** `code` is already one of the form's error codes. */
export class PhotoError extends Error {
  constructor(readonly code: "photo_type" | "photo_decode" | "photo_too_large" | "photo_upload") {
    super(code);
  }
}

export async function compressReturnPhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new PhotoError("photo_type");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoError("photo_decode");
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, RETURN_PHOTO_MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new PhotoError("photo_decode");
    ctx.drawImage(bitmap, 0, 0, width, height);
    for (const q of QUALITIES) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", q));
      if (blob && blob.type === "image/webp" && blob.size <= RETURN_PHOTO_MAX_BYTES) return blob;
    }
    throw new PhotoError("photo_too_large");
  } finally {
    bitmap.close();
  }
}

/** Compresses and uploads one photo; returns the object name to send with the request. */
export async function uploadReturnPhoto(file: File): Promise<string> {
  const blob = await compressReturnPhoto(file);
  const { createBrowserSupabase } = await import("../../lib/supabase/browser");
  const supabase = createBrowserSupabase();
  const { data } = await supabase.auth.getUser();
  const uid = data.user?.id;
  if (!uid) throw new PhotoError("photo_upload");
  const path = photoPath(uid, crypto.randomUUID());
  const { error } = await supabase.storage
    .from("return-evidence")
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new PhotoError("photo_upload");
  return path;
}
