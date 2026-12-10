// Role gate for the seller app: asks the server who this user is (api.has_permission /
// api.current_seller_ids), see @korza/shared permissions/access. UX guard only; RLS and RPCs still
// authorise every data call. The 'api' schema must be in the project's exposed schemas, otherwise
// these calls error and the gate fails closed ("error" status, never access).
import { checkSellerAccess, type AccessRpc, type AccessStatus } from "@korza/shared";
import { supabase } from "../../lib/supabase";

const api = () => supabase.schema("api");

const rpc: AccessRpc = {
  hasPermission: (key) =>
    api().rpc("has_permission", { p_key: key }) as ReturnType<AccessRpc["hasPermission"]>,
  currentSellerIds: () =>
    api().rpc("current_seller_ids") as ReturnType<AccessRpc["currentSellerIds"]>,
};

// Navigation re-runs the route guard, so remember only a positive answer briefly per user, to save
// a round trip on the common path (an admitted user clicking around). Only 'allowed' is cached:
// 'denied' and 'error' always re-check, so a newly granted or revoked seller scope takes effect on
// the very next navigation, not after a TTL. Cleared on sign-out via clearAccessCache().
const TTL_MS = 60_000;
let cached: { userId: string; at: number } | null = null;

export function clearAccessCache(): void {
  cached = null;
}

export async function getAccess(userId: string): Promise<AccessStatus> {
  if (cached && cached.userId === userId && Date.now() - cached.at < TTL_MS) return "allowed";
  const status = await checkSellerAccess(rpc);
  cached = status === "allowed" ? { userId, at: Date.now() } : null;
  return status;
}
