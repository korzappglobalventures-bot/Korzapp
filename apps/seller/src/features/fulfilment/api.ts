import { supabase } from "../../lib/supabase";
import { compressProductImage } from "../products/product-image";
import {
  actionsSchema,
  confirmResultSchema,
  invoiceSchema,
  type ConfirmResult,
  type Invoice,
  type ShipmentActions,
} from "./schema";

export class FulfilmentApiError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new FulfilmentApiError(error.message);
  return data;
}

export async function fetchActions(shipmentId: string): Promise<ShipmentActions> {
  return actionsSchema.parse(await call("seller_shipment_actions", { p_shipment_id: shipmentId }));
}

export type Step = "start_production" | "mark_ready" | "mark_packed" | "dispatch";
const RPC: Record<Step, string> = {
  start_production: "seller_start_production",
  mark_ready: "seller_mark_ready",
  mark_packed: "seller_mark_packed",
  dispatch: "seller_dispatch",
};

/** Each step answers with the whole actions object, so the screen shows what the server now says. Replays are safe. */
export async function runStep(shipmentId: string, step: Step): Promise<ShipmentActions> {
  return actionsSchema.parse(await call(RPC[step], { p_shipment_id: shipmentId }));
}

/** Shrinks the photo to WebP, uploads it to the private pack-proof bucket under this seller and shipment, then records it. */
export async function uploadPackProof(args: {
  sellerId: string;
  shipmentId: string;
  file: File;
}): Promise<ShipmentActions> {
  const blob = await compressProductImage(args.file);
  const path = `sellers/${args.sellerId}/shipments/${args.shipmentId}/${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from("pack-proof")
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new FulfilmentApiError("network");
  return actionsSchema.parse(
    await call("seller_add_pack_proof", { p_shipment_id: args.shipmentId, p_storage_path: path }),
  );
}

export async function fetchInvoice(shipmentId: string): Promise<Invoice> {
  return invoiceSchema.parse(await call("seller_get_invoice", { p_shipment_id: shipmentId }));
}

export interface GpsFix {
  lat: number;
  lng: number;
  accuracy_m: number;
}

/** Shrinks the photo to WebP and uploads it to the private delivery-proof bucket under this seller and shipment. Returns the path the confirmation records. */
export async function uploadDeliveryPhoto(args: {
  sellerId: string;
  shipmentId: string;
  file: File;
}): Promise<string> {
  const blob = await compressProductImage(args.file);
  const path = `sellers/${args.sellerId}/shipments/${args.shipmentId}/${crypto.randomUUID()}.webp`;
  const { error } = await supabase.storage
    .from("delivery-proof")
    .upload(path, blob, { contentType: "image/webp", upsert: false });
  if (error) throw new FulfilmentApiError("network");
  return path;
}

export async function confirmDelivery(args: {
  shipmentId: string;
  code: string;
  gps: GpsFix | null;
  handedTo: string | null;
  capturedAt: string;
  photoPath?: string | null;
}): Promise<ConfirmResult> {
  return confirmResultSchema.parse(
    await call("seller_confirm_delivery", {
      p_shipment_id: args.shipmentId,
      p_code: args.code,
      p_gps: args.gps,
      p_handed_to: args.handedTo,
      p_captured_at: args.capturedAt,
      p_photo_path: args.photoPath ?? null,
    }),
  );
}

export const DELIVERY_FAILED_KINDS = [
  "customer_unavailable",
  "wrong_address",
  "tried_rejected",
  "other",
] as const;
export type DeliveryFailedKind = (typeof DELIVERY_FAILED_KINDS)[number];

export async function reportDeliveryFailed(
  shipmentId: string,
  reason: string,
  kind: DeliveryFailedKind,
): Promise<ShipmentActions> {
  return actionsSchema.parse(
    await call("seller_report_delivery_failed", {
      p_shipment_id: shipmentId,
      p_reason: reason,
      p_kind: kind,
    }),
  );
}

export async function retryDelivery(shipmentId: string): Promise<ShipmentActions> {
  return actionsSchema.parse(await call("seller_retry_delivery", { p_shipment_id: shipmentId }));
}
