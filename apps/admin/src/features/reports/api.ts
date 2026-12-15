import { supabase } from "../../lib/supabase";
import {
  ordersSchema,
  serviceSchema,
  supplySchema,
  type OrdersReport,
  type ServiceReport,
  type SupplyReport,
} from "./schema";
import type { ReportWindow } from "./model";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "invalid_input"). */
export class ReportsApiError extends Error {}

async function call(name: string, window: ReportWindow): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, { p_window: window });
  if (error) throw new ReportsApiError(error.message);
  return data;
}

export async function fetchOrdersReport(window: ReportWindow): Promise<OrdersReport> {
  return ordersSchema.parse(await call("admin_report_orders", window));
}
export async function fetchSupplyReport(window: ReportWindow): Promise<SupplyReport> {
  return supplySchema.parse(await call("admin_report_supply", window));
}
export async function fetchServiceReport(window: ReportWindow): Promise<ServiceReport> {
  return serviceSchema.parse(await call("admin_report_service", window));
}
