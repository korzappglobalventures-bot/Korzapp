import { supabase } from "../../lib/supabase";
import { PAGE_SIZE, offsetForPage, type OrderStatusFilter } from "./filters";
import { adminOrderPageSchema, type AdminOrderPage } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden"). */
export class OrdersApiError extends Error {}

export async function fetchAdminOrders(
  status: OrderStatusFilter | undefined,
  page: number | undefined,
): Promise<AdminOrderPage> {
  const { data, error } = await supabase.schema("api").rpc("admin_orders", {
    p_limit: PAGE_SIZE,
    p_offset: offsetForPage(page),
    p_status: status ?? null,
  });
  if (error) throw new OrdersApiError(error.message);
  return adminOrderPageSchema.parse(data);
}
