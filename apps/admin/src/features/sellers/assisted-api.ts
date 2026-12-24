import { supabase } from "../../lib/supabase";

// Field-agent-assisted onboarding (class A 15): step 1 creates the seller's own phone-login account through the Edge
// Function create-seller-auth-user (it checks api.has_permission('sellers.onboard_assisted') with the agent's token);
// step 2 creates the draft application with that account as the owner (api.create_seller_application, 0053), so the
// seller owns the store and the agent is recorded as its creator. Both refuse without the permission.

export class AssistedApiError extends Error {}

/** The Edge Function's error code from a non-2xx answer (`{"error": "phone_already_registered"}`), else a network error. */
async function functionErrorCode(error: unknown): Promise<string> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { error?: unknown };
      if (typeof body.error === "string") return body.error;
    } catch {
      // not JSON: fall through
    }
    return `http_${context.status}`;
  }
  return "network";
}

/** Creates (or refuses) the seller's own account for this mobile number. Returns the new account's id. */
export async function createSellerAccount(phone: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke("create-seller-auth-user", {
    body: { phone },
  });
  if (error) throw new AssistedApiError(await functionErrorCode(error));
  const userId = (data as { user_id?: unknown } | null)?.user_id;
  if (typeof userId !== "string") throw new AssistedApiError("upstream_error");
  return userId;
}

export interface AssistedApplication {
  id: string;
  display_name: string;
  status: string;
}

/** The draft application, owned by the seller's account. Retrying with the same key never creates two. */
export async function createAssistedApplication(args: {
  ownerUserId: string;
  displayName: string;
  taxSegment: string;
  homeStateCode: string;
  idempotencyKey: string;
}): Promise<AssistedApplication> {
  const { data, error } = await supabase.schema("api").rpc("create_seller_application", {
    p_display_name: args.displayName,
    p_tax_segment: args.taxSegment,
    p_home_state_code: args.homeStateCode,
    p_idempotency_key: args.idempotencyKey,
    p_owner_user_id: args.ownerUserId,
  });
  if (error) throw new AssistedApiError(error.message);
  const app = data as Partial<AssistedApplication> | null;
  return {
    id: typeof app?.id === "string" ? app.id : "",
    display_name: typeof app?.display_name === "string" ? app.display_name : args.displayName,
    status: typeof app?.status === "string" ? app.status : "applied",
  };
}

/** Keys under "adminSellers.assisted.errors". Raw server text is never shown. */
export type AssistedErrorKey =
  | "phoneTaken"
  | "phoneInvalid"
  | "alreadyHasStore"
  | "forbidden"
  | "invalid"
  | "unavailable"
  | "network"
  | "unknown";

export function mapAssistedError(error: unknown): AssistedErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "phone_already_registered":
      return "phoneTaken";
    case "invalid_phone":
      return "phoneInvalid";
    case "already_has_store":
      return "alreadyHasStore";
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "server_misconfigured":
    case "upstream_error":
      return "unavailable";
    case "network":
      return "network";
  }
  if (/^http_5/.test(m)) return "unavailable";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
