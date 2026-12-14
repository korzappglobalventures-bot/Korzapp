import { supabase } from "../../lib/supabase";
import {
  makerStatusSchema,
  type MakerMethod,
  type MakerStatus,
  type WorkshopLocation,
} from "./schema";

const BUCKET = "maker-evidence";

/** PostgREST errors carry the machine code in `message` (e.g. "request_open"). Network failures carry none. */
export class MakerApiError extends Error {}

/** The only path shape the server accepts for this seller's evidence photo (migration 0105). */
export function evidencePath(sellerId: string, uuid: string): string {
  return `sellers/${sellerId}/maker/${uuid}.webp`;
}

export async function fetchMakerStatus(): Promise<MakerStatus> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("my_maker_verification", { p_seller_id: null });
  if (error) throw new MakerApiError(error.message);
  return makerStatusSchema.parse(data);
}

/** Uploads one compressed photo to a fresh path and returns that path. The bucket takes WebP up to 1 MiB and has no read policy. */
export async function uploadEvidence(sellerId: string, blob: Blob): Promise<string> {
  const path = evidencePath(sellerId, crypto.randomUUID());
  const { error } = await supabase.storage
    .from(BUCKET)
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new MakerApiError(error.message);
  return path;
}

export async function requestMaker(args: {
  sellerId: string;
  method: MakerMethod;
  note: string | null;
  files: string[];
  location: WorkshopLocation | null;
  videoUrl: string | null;
  idempotencyKey: string;
}): Promise<MakerStatus> {
  const { data, error } = await supabase.schema("api").rpc("request_maker_verification", {
    p_seller_id: args.sellerId,
    p_method: args.method,
    p_note: args.note,
    p_files: args.files,
    p_geo: args.location,
    p_video_url: args.videoUrl,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new MakerApiError(error.message);
  return makerStatusSchema.parse(data);
}
