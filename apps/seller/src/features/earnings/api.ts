import { supabase } from "../../lib/supabase";
import { earningsSchema, type Earnings, type EarningsCursor } from "./schema";

export class EarningsApiError extends Error {}
export const EARNINGS_PAGE_SIZE = 25;

export async function fetchEarnings(after: EarningsCursor | null): Promise<Earnings> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_earnings", { p_limit: EARNINGS_PAGE_SIZE, p_after: after });
  if (error) throw new EarningsApiError(error.message);
  return earningsSchema.parse(data);
}
