import { supabase } from "../../lib/supabase";
import { PAGE_SIZE, offsetForPage, type SellerStatusFilter } from "./filters";
import {
  sellerOrderDetailSchema,
  sellerOrderPageSchema,
  type SellerOrderDetail,
  type SellerOrderPage,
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
