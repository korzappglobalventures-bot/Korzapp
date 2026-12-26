import { z } from "zod";
import { supabase } from "../../lib/supabase";

export class BrandsApiError extends Error {}

const brandSchema = z.object({
  id: z.string(),
  name: z.string(),
  verified: z.boolean(),
  products: z.number().int(),
});
export type MyBrand = z.infer<typeof brandSchema>;

export async function fetchMyBrands(sellerId: string): Promise<MyBrand[]> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_my_brands", { p_seller_id: sellerId });
  if (error) throw new BrandsApiError(error.message);
  return z.array(brandSchema).parse(data);
}

export async function renameBrand(a: {
  sellerId: string;
  brandId: string;
  name: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_rename_brand", {
    p_seller_id: a.sellerId,
    p_brand_id: a.brandId,
    p_name: a.name,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new BrandsApiError(error.message);
}

export async function deleteBrand(a: {
  sellerId: string;
  brandId: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_delete_brand", {
    p_seller_id: a.sellerId,
    p_brand_id: a.brandId,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new BrandsApiError(error.message);
}

/** Maps a server code to a key under wave3Seller.brands.errors. Raw server text is never shown. */
export function brandErrorKey(
  error: unknown,
): "taken" | "verified" | "inUse" | "invalid" | "unknown" {
  switch (error instanceof Error ? error.message : "") {
    case "brand_name_taken":
      return "taken";
    case "brand_verified":
      return "verified";
    case "brand_in_use":
      return "inUse";
    case "invalid_input":
      return "invalid";
    default:
      return "unknown";
  }
}
