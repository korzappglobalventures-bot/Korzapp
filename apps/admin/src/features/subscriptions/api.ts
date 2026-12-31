import { supabase } from "../../lib/supabase";
import {
  planListSchema,
  queueSchema,
  type BillingPeriod,
  type Plan,
  type Queue,
  type SubscriptionStatus,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "invalid_input", ...). */
export class SubscriptionsApiError extends Error {}

type Failure = { message: string } | null;
const check = (error: Failure) => {
  if (error) throw new SubscriptionsApiError(error.message);
};

export async function fetchPlans(): Promise<Plan[]> {
  const { data, error } = await supabase.schema("api").rpc("admin_subscription_plans");
  check(error);
  return planListSchema.parse(data);
}

export async function savePlan(input: {
  id: string | null;
  name: string;
  pricePaise: number;
  billingPeriod: BillingPeriod;
  active: boolean;
  expectedVersion: number | null;
}): Promise<Plan> {
  const { data, error } = await supabase.schema("api").rpc("admin_save_subscription_plan", {
    p_plan_id: input.id,
    p_name: input.name,
    p_price_paise: input.pricePaise,
    p_billing_period: input.billingPeriod,
    p_active: input.active,
    p_expected_version: input.expectedVersion,
  });
  check(error);
  return data as Plan;
}

export async function fetchQueue(status: SubscriptionStatus | null): Promise<Queue> {
  const { data, error } = await supabase.schema("api").rpc("admin_subscription_queue", {
    p_status: status,
    p_limit: 50,
    p_after: null,
  });
  check(error);
  return queueSchema.parse(data);
}

export async function recordPayment(input: {
  subscriptionId: string;
  reference: string;
  reason: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("admin_subscription_record_payment", {
    p_subscription_id: input.subscriptionId,
    p_reference: input.reference,
    p_reason: input.reason,
  });
  check(error);
}

export async function decideSubscription(input: {
  subscriptionId: string;
  decision: "approve" | "reject";
  reason: string | null;
  expectedVersion: number;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("admin_subscription_decide", {
    p_subscription_id: input.subscriptionId,
    p_decision: input.decision,
    p_reason: input.reason,
    p_expected_version: input.expectedVersion,
  });
  check(error);
}
