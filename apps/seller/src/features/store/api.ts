import type { StorePatch } from "@korza/shared";
import { supabase } from "../../lib/supabase";
import { logoStoragePath } from "./logo";
import { storeProfileSchema, type StoreProfile } from "./schema";

const BUCKET = "store-logos";

/** PostgREST errors carry the machine code in `message` (e.g. "stale_version"). Network failures carry none. */
export class StoreApiError extends Error {}

export async function fetchStore(): Promise<StoreProfile> {
  const { data, error } = await supabase.schema("api").rpc("get_my_store", { p_seller_id: null });
  if (error) throw new StoreApiError(error.message);
  return storeProfileSchema.parse(data);
}

/** Migration 0043. Waits for the server; the caller shows the saved state only after this resolves. */
export async function saveStore(args: {
  sellerId: string;
  expectedVersion: number;
  patch: StorePatch;
  idempotencyKey: string;
}): Promise<StoreProfile> {
  const { data, error } = await supabase.schema("api").rpc("update_store_profile", {
    p_seller_id: args.sellerId,
    p_expected_version: args.expectedVersion,
    p_patch: args.patch,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new StoreApiError(error.message);
  return storeProfileSchema.parse(data);
}

/** Uploads a compressed logo to a fresh path and returns that path (never overwrites an existing object). */
export async function uploadLogo(sellerId: string, blob: Blob): Promise<string> {
  const path = logoStoragePath(sellerId, crypto.randomUUID());
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new StoreApiError(error.message);
  return path;
}

/** Public URL of a stored logo (the bucket is public). */
export function logoUrl(path: string): string {
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
