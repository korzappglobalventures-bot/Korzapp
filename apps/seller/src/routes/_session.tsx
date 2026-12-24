import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { SellerShell } from "../features/shell/seller-shell";
import { supabase } from "../lib/supabase";

// Pathless layout for the ONE screen a person with no seller yet must reach: "Create your store" (/onboarding). It needs a session but, unlike
// _authed, NOT a seller scope: self-serve onboarding starts with a signed-in number that belongs to no seller. api.create_seller_application
// then makes the person the owner, after which every other screen (including /onboarding/status) passes the _authed seller check. Do not
// move any other route here: data screens must stay behind the seller-scope check.
export const Route = createFileRoute("/_session")({
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/login", search: { next: location.href } });
    }
    return { session: data.session };
  },
  component: SessionLayout,
});

function SessionLayout() {
  return (
    <SellerShell bare>
      <Outlet />
    </SellerShell>
  );
}
