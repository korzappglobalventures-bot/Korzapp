// Role gate for the admin app: asks the server who this user is (api.holds_permission /
// api.current_seller_ids), see @korza/shared permissions/access. It uses holds_permission, NOT has_permission: since 0040
// has_permission denies platform permissions below AAL2, and this gate must run at AAL1 so the user can be sent to the
// TOTP step. holds_permission only answers "does this user hold an admin role"; the server still authorises every data call. UX guard only; RLS and RPCs still
// authorise every data call. The 'api' schema must be in the project's exposed schemas, otherwise
// these calls error and the gate fails closed ("error" status, never access).
import { checkAdminAccess, type AccessRpc, type AccessStatus } from "@korza/shared";
import { supabase } from "../../lib/supabase";

const api = () => supabase.schema("api");

const rpc: AccessRpc = {
  hasPermission: (key) =>
    api().rpc("holds_permission", { p_key: key }) as ReturnType<AccessRpc["hasPermission"]>,
  currentSellerIds: () =>
    api().rpc("current_seller_ids") as ReturnType<AccessRpc["currentSellerIds"]>,
};

// Navigation re-runs the route guard, so remember only a positive answer briefly per user, to save
// a round trip on the common path (an admitted user clicking around). Only 'allowed' is cached:
// 'denied' and 'error' always re-check, so a newly granted or revoked permission takes effect on
// the very next navigation, not after a TTL. Cleared on sign-out via clearAccessCache().
const TTL_MS = 60_000;
let cached: { userId: string; at: number } | null = null;

export function clearAccessCache(): void {
  cached = null;
}

/**
 * A person whose role request was approved holds nothing yet: the grant is an invitation (migration 0112). While holds_permission
 * says no, ask whether an invitation is waiting. At AAL1 the answer is "allowed" so the route guard sends them to the TOTP step
 * (UI routing only: every data call is still authorised by the server, and an invited person holds no permission). At AAL2 the
 * server activates the invitation, and the role gate is asked again. Anything unclear stays "denied".
 */
async function resolveInvitation(): Promise<AccessStatus> {
  try {
    const waiting = await api().rpc("my_staff_invitation");
    if (waiting.error || (waiting.data as { pending?: boolean } | null)?.pending !== true) {
      return "denied";
    }
    const activated = await api().rpc("activate_staff_membership");
    if (!activated.error) return await checkAdminAccess(rpc);
    return activated.error.message === "aal2_required" ? "allowed" : "denied";
  } catch {
    return "denied";
  }
}

export async function getAccess(userId: string): Promise<AccessStatus> {
  if (cached && cached.userId === userId && Date.now() - cached.at < TTL_MS) return "allowed";
  let status = await checkAdminAccess(rpc);
  if (status === "denied") {
    status = await resolveInvitation();
    // Only a role the server confirmed is remembered, never the "go and do TOTP" answer.
    if (status === "allowed") return status;
  }
  cached = status === "allowed" ? { userId, at: Date.now() } : null;
  return status;
}
