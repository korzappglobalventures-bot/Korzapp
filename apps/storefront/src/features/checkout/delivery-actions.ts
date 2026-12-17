"use server";

// Re-run the delivery preview for the address the customer just picked (checkout section 1). Read only.
// place_order re-checks everything, so this only decides what the screen offers.
import { callRpc, RpcError } from "../../lib/rpc";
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

/** Ask for a rider quote for the shops in the cart that use rider delivery (migration 0173). The worker answers within seconds; the page then reads the preview again. */
export async function requestRiderQuote(addressId: string): Promise<{ status: "ok" | "error" }> {
  if (typeof addressId !== "string" || !UUID.test(addressId)) return { status: "error" };
  try {
    await callRpc("request_delivery_quote", { p_address_id: addressId });
    return { status: "ok" };
  } catch {
    return { status: "error" };
  }
}
