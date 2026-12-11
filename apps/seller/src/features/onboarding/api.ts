import { supabase } from "../../lib/supabase";
import { applicationSchema, type Application } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "not_found"). Network failures carry none. */
export class ApplicationApiError extends Error {}

/** Migration 0047. A null id resolves the caller's only application. */
export async function fetchApplication(): Promise<Application> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_my_application", { p_seller_id: null });
  if (error) throw new ApplicationApiError(error.message);
  return applicationSchema.parse(data);
}

/**
 * api.create_seller_application arrives with migration 0048 (docs/SELLER-ONBOARDING.md section 3). Until it exists the call fails
 * with "could not find the function" and the form shows the "not available yet" message. Waits for the server; no optimistic state.
 */
export async function createApplication(args: {
  displayName: string;
  taxSegment: string;
  homeStateCode: string;
  idempotencyKey: string;
}): Promise<Application> {
  const { data, error } = await supabase.schema("api").rpc("create_seller_application", {
    p_display_name: args.displayName,
    p_tax_segment: args.taxSegment,
    p_home_state_code: args.homeStateCode,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new ApplicationApiError(error.message);
  return applicationSchema.parse(data);
}
