import { supabase } from "../../lib/supabase";
import { adminOrderDetailSchema, type AdminOrderDetail } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "not_found"). */
export class OrderDetailApiError extends Error {}

export async function fetchAdminOrderDetail(orderId: string): Promise<AdminOrderDetail> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("admin_order_detail", { p_order_id: orderId });
  if (error) throw new OrderDetailApiError(error.message);
  return adminOrderDetailSchema.parse(data);
}
