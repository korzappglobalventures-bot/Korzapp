// Role gate for the seller and admin SPAs. It answers one question at sign-in: "may this signed-in
// user use this app at all?" using the SAME server functions RLS and RPCs use, api.has_permission(key)
// and api.current_seller_ids(). It is a UX guard: every data call is still authorised on the server
// (docs/RULES.md section 6). Fails closed: a failed check is never treated as access.
// Pure: the Supabase client is injected through AccessRpc, so this is unit-testable without a network.

/** Result of an access check. "error" means the check itself failed (network, schema not exposed). */
export type AccessStatus = "allowed" | "denied" | "error";

type RpcReply<T> = PromiseLike<{ data: T | null; error: unknown }>;

/** The two server functions the gate may call. Apps adapt supabase.schema("api").rpc(...) to this. */
export interface AccessRpc {
  hasPermission(key: string): RpcReply<boolean>;
  currentSellerIds(): RpcReply<string[]>;
}

/**
 * Admin entry = holding at least one of these platform permission keys. Every platform role in the
 * draft mapping (migration 0005, docs/DBSCHEMA.md 25.3) holds one of them, and super_admin holds all.
 * There is no single "may use admin" key and migration 0006 is reserved for `parties`, so the gate
 * is an any-of over this list. Revisit when the RBAC mapping is confirmed with the client.
 */
export const ADMIN_ENTRY_PERMISSIONS = [
  "orders.view", // ops_admin, support_agent, super_admin
  "listings.moderate", // catalog_moderator
  "fees.edit", // finance_maker
  "settlement.approve", // finance_checker
  "grievance.manage", // grievance_officer
  "audit.view", // compliance_officer
  "sellers.onboard_assisted", // field_agent
] as const;

async function settle<T>(
  call: () => RpcReply<T>,
): Promise<{ ok: true; data: T | null } | { ok: false }> {
  try {
    const { data, error } = await call();
    return error ? { ok: false } : { ok: true, data };
  } catch {
    return { ok: false };
  }
}

/** allowed if the user holds ANY admin entry permission; denied only if every check succeeded and said no. */
export async function checkAdminAccess(rpc: AccessRpc): Promise<AccessStatus> {
  const results = await Promise.all(
    ADMIN_ENTRY_PERMISSIONS.map((key) => settle(() => rpc.hasPermission(key))),
  );
  if (results.some((r) => r.ok && r.data === true)) return "allowed";
  return results.every((r) => r.ok) ? "denied" : "error";
}

/**
 * allowed if the user is scoped to at least one seller (owner or active staff). This admits every
 * seller-scoped role, including seller_delivery_agent; module-level limits are enforced by the
 * per-feature RPCs, not by this gate.
 */
export async function checkSellerAccess(rpc: AccessRpc): Promise<AccessStatus> {
  const r = await settle(() => rpc.currentSellerIds());
  if (!r.ok || !Array.isArray(r.data)) return "error";
  return r.data.length > 0 ? "allowed" : "denied";
}
