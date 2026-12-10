import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getAccess } from "../features/auth/access";
import { getMfaStep } from "../features/auth/mfa/mfa";
import { NoAccess } from "../features/auth/no-access";
import { AdminShell } from "../features/shell/admin-shell";
import { supabase } from "../lib/supabase";

// Pathless layout: everything under routes/_authed/ requires a session AND an admin permission.
// UX guard only; authorisation is enforced by RLS and RPC permission checks on the server.
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/login", search: { next: location.href } });
    }
    const access = await getAccess(data.session.user.id);
    if (access !== "allowed") return { access };
    // Phone OTP gives AAL1; every admin screen needs the TOTP step (AAL2) as well.
    const step = await getMfaStep();
    if (step === "error") return { access: "error" as const };
    if (step !== "ok") {
      throw redirect({
        to: step === "enroll" ? "/mfa/enroll" : "/mfa/verify",
        search: { next: location.href },
      });
    }
    return { access };
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  const { access } = Route.useRouteContext();
  return access === "allowed" ? (
    <AdminShell>
      <Outlet />
    </AdminShell>
  ) : (
    <NoAccess reason={access} />
  );
}
