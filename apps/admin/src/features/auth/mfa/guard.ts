import { safeNextPath } from "@korza/shared";
import { redirect } from "@tanstack/react-router";
import { supabase } from "../../../lib/supabase";
import { getAccess } from "../access";
import { getMfaStep } from "./mfa";

/**
 * beforeLoad for /mfa/enroll and /mfa/verify. Needs a session and an allowed role (a denied user
 * is sent to "/", where NoAccess explains); sends the user to the right step, or on to `next` when
 * already at AAL2. Returns "error" when the assurance level could not be read.
 */
export async function mfaRouteGuard(
  expected: "enroll" | "verify",
  next: string | undefined,
): Promise<"error" | "ready"> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) throw redirect({ to: "/login", search: next ? { next } : {} });
  if ((await getAccess(data.session.user.id)) !== "allowed") throw redirect({ to: "/" });
  const step = await getMfaStep();
  if (step === "error") return "error";
  if (step === "ok") throw redirect({ href: safeNextPath(next, "/") });
  if (step !== expected) {
    throw redirect({
      to: step === "enroll" ? "/mfa/enroll" : "/mfa/verify",
      search: next ? { next } : {},
    });
  }
  return "ready";
}
