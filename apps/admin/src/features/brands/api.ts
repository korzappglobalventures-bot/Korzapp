import { supabase } from "../../lib/supabase";
import { z } from "zod";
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

export const renameBrand = async (a: {
  id: string;
  name: string;
  reason: string;
}): Promise<Brand> =>
  brandSchema.parse(
    await rpc("admin_brand_rename", {
      p_brand_id: a.id,
      p_name: a.name.trim(),
      p_reason: a.reason.trim(),
    }),
  );

export const mergeBrand = async (a: { from: string; into: string; reason: string }) =>
  z.object({ brand: brandSchema, moved: z.number() }).parse(
    await rpc("admin_brand_merge", {
      p_from: a.from,
      p_into: a.into,
      p_reason: a.reason.trim(),
    }),
  );

export const deleteBrand = async (a: { id: string; reason: string }) =>
  rpc("admin_brand_delete", { p_brand_id: a.id, p_reason: a.reason.trim() });

export const searchBrands = async (query: string) =>
  (await fetchBrands({ query, filter: "all", after: null })).items;

export type BrandErrorKey =
  | "forbidden"
  | "notFound"
  | "invalid"
  | "nameTaken"
  | "inUse"
  | "notShared"
  | "network"
  | "unknown";
export function mapBrandError(error: unknown): BrandErrorKey {
  const m = error instanceof Error ? error.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "not_found") return "notFound";
  if (m === "invalid_input") return "invalid";
  if (m === "brand_name_taken") return "nameTaken";
  if (m === "brand_in_use") return "inUse";
  if (m === "brand_not_shared") return "notShared";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
