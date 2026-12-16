import { supabase } from "../../lib/supabase";
import { ProductsApiError } from "./api";
import {
  RATE_REQUESTS_LIMIT,
  rateRequestsSchema,
  submitRateRequestSchema,
  withdrawRateRequestSchema,
} from "./rate-requests";

export async function fetchRateRequests() {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_rate_requests", { p_limit: RATE_REQUESTS_LIMIT });
  if (error) throw new ProductsApiError(error.message);
  return rateRequestsSchema.parse(data);
}

export async function requestRateChange(a: { productId: string; bps: number; reason: string }) {
  const { data, error } = await supabase.schema("api").rpc("seller_request_rate_change", {
    p_product_id: a.productId,
    p_bps: a.bps,
    p_reason: a.reason,
  });
  if (error) throw new ProductsApiError(error.message);
  return submitRateRequestSchema.parse(data);
}

export async function withdrawRateRequest(requestId: string) {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_withdraw_rate_request", { p_request_id: Number(requestId) });
  if (error) throw new ProductsApiError(error.message);
  return withdrawRateRequestSchema.parse(data);
}
