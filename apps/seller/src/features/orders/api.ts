import { supabase } from "../../lib/supabase";
import { PAGE_SIZE, offsetForPage, type SellerStatusFilter } from "./filters";
import {
  shipmentActionSchema,
  sellerOrderDetailSchema,
  sellerOrderPageSchema,
  type SellerOrderDetail,
  type SellerOrderPage,
  type ShipmentActionResult,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "not_found"). */
export class OrdersApiError extends Error {}

export async function fetchSellerOrders(
  status: SellerStatusFilter | undefined,
  page: number | undefined,
): Promise<SellerOrderPage> {
  const { data, error } = await supabase.schema("api").rpc("seller_orders", {
    p_limit: PAGE_SIZE,
    p_offset: offsetForPage(page),
    p_status: status ?? null,
  });
  if (error) throw new OrdersApiError(error.message);
  return sellerOrderPageSchema.parse(data);
}

export async function fetchSellerOrder(shipmentId: string): Promise<SellerOrderDetail> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_seller_order", { p_shipment_id: shipmentId });
  if (error) throw new OrdersApiError(error.message);
  return sellerOrderDetailSchema.parse(data);
}

/** Migration 0038: confirmed -> seller_accepted. Replays return the same body. */
export async function acceptShipment(shipmentId: string): Promise<ShipmentActionResult> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_accept_shipment", { p_shipment_id: shipmentId });
  if (error) throw new OrdersApiError(error.message);
  return shipmentActionSchema.parse(data);
}

/** Migration 0038: confirmed -> cancelled (stock-out or capacity). The reason is required, max 200 characters. */
export async function rejectShipment(
  shipmentId: string,
  reason: string,
): Promise<ShipmentActionResult> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_reject_shipment", { p_shipment_id: shipmentId, p_reason: reason });
  if (error) throw new OrdersApiError(error.message);
  return shipmentActionSchema.parse(data);
}
