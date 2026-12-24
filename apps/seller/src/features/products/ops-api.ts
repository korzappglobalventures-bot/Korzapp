import { z } from "zod";
import { supabase } from "../../lib/supabase";
import { ProductsApiError } from "./api";

/** Seller product tools added in wave 3 (migrations 0230 and 0231). Every call is advisory for the page: a failure hides the section. */

export const capacitySchema = z.object({
  product_id: z.string(),
  daily_capacity: z.number().int().nullable(),
  ordered_today: z.number().int(),
});
export type ProductCapacity = z.infer<typeof capacitySchema>;

export async function fetchProductCapacity(productId: string): Promise<ProductCapacity> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_get_product_capacity", { p_product_id: productId });
  if (error) throw new ProductsApiError(error.message);
  return capacitySchema.parse(data);
}

/** `capacity` null clears the cap. */
export async function setProductCapacity(a: {
  productId: string;
  capacity: number | null;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_product_capacity", {
    p_product_id: a.productId,
    p_capacity: a.capacity,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new ProductsApiError(error.message);
}

export const stockRuleSchema = z.object({
  product_id: z.string(),
  pause_at_zero: z.boolean(),
  auto_paused: z.boolean(),
});
export type StockRule = z.infer<typeof stockRuleSchema>;

export async function fetchStockRule(productId: string): Promise<StockRule> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_get_stock_rule", { p_product_id: productId });
  if (error) throw new ProductsApiError(error.message);
  return stockRuleSchema.parse(data);
}

export async function setPauseAtZero(a: {
  productId: string;
  enabled: boolean;
  idempotencyKey: string;
}): Promise<StockRule> {
  const { data, error } = await supabase.schema("api").rpc("seller_set_pause_at_zero", {
    p_product_id: a.productId,
    p_enabled: a.enabled,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new ProductsApiError(error.message);
  return stockRuleSchema.parse(data);
}

/** Private cost prices of one product's variants (migration 0237). Only the shop's owner side can read them. */
export const skuCostsSchema = z.object({
  product_id: z.string(),
  items: z.array(z.object({ sku_id: z.string(), cost_paise: z.number().int() })),
});
export type SkuCosts = z.infer<typeof skuCostsSchema>;

export async function fetchSkuCosts(productId: string): Promise<SkuCosts> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_get_sku_costs", { p_product_id: productId });
  if (error) throw new ProductsApiError(error.message);
  return skuCostsSchema.parse(data);
}

/** `costPaise` null clears the cost. */
export async function setSkuCost(a: {
  skuId: string;
  costPaise: number | null;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_sku_cost", {
    p_sku_id: a.skuId,
    p_cost_paise: a.costPaise,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new ProductsApiError(error.message);
}
