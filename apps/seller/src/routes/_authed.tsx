import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "../lib/supabase";

// Pathless layout: everything under routes/_authed requires a session. The check reads the
// locally stored session (refreshed if expired); data access is still enforced by RLS.
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/login", search: { next: location.href } });
    }
    return { session: data.session };
  },
  component: Outlet,
});
