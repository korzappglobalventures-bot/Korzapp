import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getAccess } from "../features/auth/access";
import { NoAccess } from "../features/auth/no-access";
import { SellerShell } from "../features/shell/seller-shell";
import { supabase } from "../lib/supabase";

// Pathless layout: everything under routes/_authed requires a session AND a seller scope. The
// session check reads the locally stored session (refreshed if expired); the seller check asks
// the server. Data access is still enforced by RLS.
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/login", search: { next: location.href } });
    }
    return { session: data.session, access: await getAccess(data.session.user.id) };
  },
  component: AuthedLayout,
});

function AuthedLayout() {
  const { access } = Route.useRouteContext();
  return access === "allowed" ? (
    <SellerShell>
      <Outlet />
    </SellerShell>
  ) : (
    <NoAccess reason={access} />
  );
}
