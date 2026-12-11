import { supabase } from "../../lib/supabase";
import { PRODUCTS_PAGE_SIZE, type ProductStatus } from "./filters";
import { productsPageSchema, type ProductsCursor, type ProductsPage } from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class ProductsApiError extends Error {}

/** One keyset page (migration 0056). `after` is the cursor the previous page returned. */
export async function fetchSellerProducts(
  status: ProductStatus | undefined,
  query: string | undefined,
  after: ProductsCursor | null,
): Promise<ProductsPage> {
  const { data, error } = await supabase.schema("api").rpc("seller_products", {
    p_status: status ?? null,
    p_query: query ?? null,
    p_limit: PRODUCTS_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new ProductsApiError(error.message);
  return productsPageSchema.parse(data);
}
