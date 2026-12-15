"use server";

// Re-run the delivery preview for the address the customer just picked (checkout section 1). Read only.
// place_order re-checks everything, so this only decides what the screen offers.
import { RpcError } from "../../lib/rpc";
import type { DeliveryView } from "./delivery";
import { getDeliveryFor } from "./delivery-api";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeliveryPreviewResult =
  { status: "ok"; delivery: DeliveryView | null } | { status: "error"; code: string };

export async function previewDelivery(addressId: string): Promise<DeliveryPreviewResult> {
  if (typeof addressId !== "string" || !UUID.test(addressId))
    return { status: "error", code: "invalid_input" };
  try {
    return { status: "ok", delivery: await getDeliveryFor(addressId) };
  } catch (e) {
    return { status: "error", code: e instanceof RpcError ? e.code : "network" };
  }
}
