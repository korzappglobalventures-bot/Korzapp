import { supabase } from "../../lib/supabase";
import { performanceSchema, type Performance, type PerformanceWindow } from "./schema";

export class PerformanceApiError extends Error {}

export async function fetchPerformance(windowDays: PerformanceWindow): Promise<Performance> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_performance", { p_window_days: windowDays });
  if (error) throw new PerformanceApiError(error.message);
  return performanceSchema.parse(data);
}
