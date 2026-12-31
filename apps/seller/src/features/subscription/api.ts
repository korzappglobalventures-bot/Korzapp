import { supabase } from "../../lib/supabase";
import { planListSchema, subscriptionSchema, type Plan, type Subscription } from "./schema";

export class SubscriptionApiError extends Error {}

export async function fetchPlans(): Promise<Plan[]> {
  const { data, error } = await supabase.schema("api").rpc("list_subscription_plans");
  if (error) throw new SubscriptionApiError(error.message);
  return planListSchema.parse(data);
}

export async function fetchMySubscription(): Promise<Subscription | null> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_my_subscription", { p_seller_id: null });
  if (error) throw new SubscriptionApiError(error.message);
  const current = (data as { current: unknown } | null)?.current ?? null;
  return current ? subscriptionSchema.parse(current) : null;
}

export async function requestSubscription(args: {
  planId: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_request_subscription", {
    p_seller_id: null,
    p_plan_id: args.planId,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new SubscriptionApiError(error.message);
}

export async function setSponsoredProduct(args: {
  subscriptionId: string;
  productId: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_sponsored_product", {
    p_seller_id: null,
    p_subscription_id: args.subscriptionId,
    p_product_id: args.productId,
  });
  if (error) throw new SubscriptionApiError(error.message);
}
