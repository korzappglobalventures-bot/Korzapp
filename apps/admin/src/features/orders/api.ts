import { supabase } from "../../lib/supabase";
import { PAGE_SIZE, offsetForPage, type OrderStatusFilter } from "./filters";
import {
  adminOrderPageSchema,
  sellerOptionsSchema,
  type AdminOrderPage,
  type SellerOption,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden"). */
export class OrdersApiError extends Error {}

export async function fetchAdminOrders(
  status: OrderStatusFilter | undefined,
  page: number | undefined,
  sellerId?: string,
): Promise<AdminOrderPage> {
  const { data, error } = await supabase.schema("api").rpc("admin_orders", {
    p_limit: PAGE_SIZE,
    p_offset: offsetForPage(page),
    p_status: status ?? null,
    p_seller_id: sellerId ?? null,
  });
  if (error) throw new OrdersApiError(error.message);
  return adminOrderPageSchema.parse(data);
}

/** The shops that have orders, for the filter dropdown. */
export async function fetchOrderSellerOptions(): Promise<SellerOption[]> {
  const { data, error } = await supabase.schema("api").rpc("admin_order_seller_options");
  if (error) throw new OrdersApiError(error.message);
  return sellerOptionsSchema.parse(data);
}
