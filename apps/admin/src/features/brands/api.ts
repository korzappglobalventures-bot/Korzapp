import { supabase } from "../../lib/supabase";
import {
  brandDetailSchema,
  brandPageSchema,
  brandSchema,
  type Brand,
  type BrandDetail,
  type BrandFilter,
  type Cursor,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "not_found", "invalid_input"). */
export class BrandsApiError extends Error {}
const rpc = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new BrandsApiError(error.message);
  return data;
};

export const fetchBrands = async (a: {
  query: string;
  filter: BrandFilter;
  after: Cursor | null;
}) =>
  brandPageSchema.parse(
    await rpc("admin_brands_list", {
      p_query: a.query.trim() || null,
      p_filter: a.filter,
      p_limit: 50,
      p_after: a.after,
    }),
  );

export const fetchBrandDetail = async (id: string): Promise<BrandDetail> =>
  brandDetailSchema.parse(await rpc("admin_brand_detail", { p_brand_id: id }));

export const setBrandVerified = async (a: {
  id: string;
  verified: boolean;
  reason: string;
}): Promise<Brand> =>
  brandSchema.parse(
    await rpc("admin_brand_set_verified", {
      p_brand_id: a.id,
      p_verified: a.verified,
      p_reason: a.reason.trim(),
    }),
  );

export type BrandErrorKey = "forbidden" | "notFound" | "invalid" | "network" | "unknown";
export function mapBrandError(error: unknown): BrandErrorKey {
  const m = error instanceof Error ? error.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "not_found") return "notFound";
  if (m === "invalid_input") return "invalid";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
