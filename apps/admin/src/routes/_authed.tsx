import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getAccess } from "../features/auth/access";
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
    return { access: await getAccess(data.session.user.id) };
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
