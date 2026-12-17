import { supabase } from "../../lib/supabase";
import { compressProductImage } from "../products/product-image";
import {
  pickupAnswerSchema,
  qcAnswerSchema,
  returnAnswerSchema,
  returnDetailSchema,
  returnsPageSchema,
  riderPickupSchema,
  type AcceptMode,
  type GpsFix,
  type PickupAnswer,
  type QcAnswer,
  type ReturnAnswer,
  type ReturnCursor,
  type ReturnDetail,
  type ReturnGroup,
  type ReturnsPage,
  type RiderPickup,
} from "./schema";

export class ReturnsApiError extends Error {}
export const RETURNS_PAGE_SIZE = 20;
export const EVIDENCE_BUCKET = "return-evidence";
/** A signed link lives this many seconds; the screen asks for a new one when it is reloaded. */
export const EVIDENCE_URL_SECONDS = 60;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ReturnsApiError(error.message);
  return data;
}

export async function fetchReturns(
  group: ReturnGroup | null,
  after: ReturnCursor | null,
): Promise<ReturnsPage> {
  return returnsPageSchema.parse(
    await call("seller_returns", {
      p_group: group,
      p_limit: RETURNS_PAGE_SIZE,
      p_after_at: after?.at ?? null,
      p_after_id: after?.id ?? null,
    }),
  );
}

export async function fetchRiderPickup(returnId: string): Promise<RiderPickup> {
  return riderPickupSchema.parse(await call("get_return_pickup", { p_return_id: returnId }));
}

export async function requestRiderPickup(returnId: string): Promise<void> {
  await call("request_return_pickup", { p_return_id: returnId });
}

export async function cancelRiderPickup(a: { returnId: string; reason: string }): Promise<void> {
  await call("cancel_return_pickup", { p_return_id: a.returnId, p_reason: a.reason });
}

export async function fetchReturn(returnId: string): Promise<ReturnDetail> {
  return returnDetailSchema.parse(await call("seller_return_detail", { p_id: returnId }));
}

/** `mode` null accepts the way the customer chose. */
export async function acceptReturn(a: {
  returnId: string;
  mode: AcceptMode | null;
}): Promise<ReturnAnswer> {
  return returnAnswerSchema.parse(
    await call("seller_accept_return", { p_id: a.returnId, p_mode: a.mode }),
  );
}

export async function rejectReturn(a: { returnId: string; reason: string }): Promise<ReturnAnswer> {
  return returnAnswerSchema.parse(
    await call("seller_reject_return", { p_id: a.returnId, p_reason: a.reason }),
  );
}

/** A short-lived link to one photo in the private bucket. The storage policy lets only the request's seller read it. */
export async function fetchEvidenceUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrl(path, EVIDENCE_URL_SECONDS);
  if (error || !data?.signedUrl) throw new ReturnsApiError(error?.message ?? "no_url");
  return data.signedUrl;
}

/** The only path shape the server accepts for a seller's return photo (migration 0132). */
export function evidencePath(sellerId: string, uuid: string): string {
  return `sellers/${sellerId}/returns/${uuid}.webp`;
}

/** Shrinks the photo to WebP and uploads it to the private return-evidence bucket under this seller. Returns the path the RPC records. */
export async function uploadReturnPhoto(args: { sellerId: string; file: File }): Promise<string> {
  const blob = await compressProductImage(args.file);
  const path = evidencePath(args.sellerId, crypto.randomUUID());
  const { error } = await supabase.storage
    .from(EVIDENCE_BUCKET)
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new ReturnsApiError("network");
  return path;
}

export async function confirmReturnPickup(a: {
  returnId: string;
  code: string;
  gps: GpsFix | null;
  handedBy: string | null;
  photos: string[];
}): Promise<PickupAnswer> {
  return pickupAnswerSchema.parse(
    await call("seller_confirm_return_pickup", {
      p_id: a.returnId,
      p_code: a.code,
      p_gps: a.gps,
      p_handed_by: a.handedBy,
      p_photos: a.photos,
    }),
  );
}

export async function recordReturnQc(a: {
  returnId: string;
  outcome: "pass" | "fail";
  notes: string | null;
  restock: { order_item_id: string; qty: number }[];
  photos: string[];
}): Promise<QcAnswer> {
  return qcAnswerSchema.parse(
    await call("seller_record_return_qc", {
      p_id: a.returnId,
      p_outcome: a.outcome,
      p_notes: a.notes,
      p_restock: a.restock,
      p_photos: a.photos,
    }),
  );
}
