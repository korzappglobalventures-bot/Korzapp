import { supabase } from "../../lib/supabase";
import { SELLERS_PAGE_SIZE, type SellersSearch } from "./filters";
import {
  funnelSchema,
  sellerDetailSchema,
  sellersPageSchema,
  type SellerDetail,
  type SellerFunnel,
  type SellersCursor,
  type SellersPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden", "not_found"). */
export class SellersApiError extends Error {}

export async function fetchSellers(
  search: SellersSearch,
  after: SellersCursor | null,
): Promise<SellersPage> {
  const { data, error } = await supabase.schema("api").rpc("admin_sellers_list", {
    p_q: search.q ?? null,
    p_status: search.status ?? null,
    p_segment: search.segment ?? null,
    p_sort: search.sort ?? "newest",
    p_limit: SELLERS_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new SellersApiError(error.message);
  return sellersPageSchema.parse(data);
}

/** Opening the detail writes an audit row (it shows tax identifiers as last four). */
export async function fetchSellerDetail(sellerId: string): Promise<SellerDetail> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("admin_seller_detail", { p_seller_id: sellerId });
  if (error) throw new SellersApiError(error.message);
  return sellerDetailSchema.parse(data);
}

export async function fetchSellerFunnel(): Promise<SellerFunnel> {
  const { data, error } = await supabase.schema("api").rpc("admin_seller_funnel");
  if (error) throw new SellersApiError(error.message);
  return funnelSchema.parse(data);
}
