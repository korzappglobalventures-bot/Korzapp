import { supabase } from "../../../lib/supabase";
import { trendSchema, type Trend } from "./schema";

export class TrendApiError extends Error {}

export async function fetchTrend(days: number): Promise<Trend> {
  const { data, error } = await supabase.schema("api").rpc("seller_sales_trend", { p_days: days });
  if (error) throw new TrendApiError(error.message);
  return trendSchema.parse(data);
}
