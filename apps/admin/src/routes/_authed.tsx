import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "../lib/supabase";

// Pathless layout: everything under routes/_authed/ requires a session. This is a UX guard only;
// authorisation is enforced by RLS and RPC permission checks on the server.
export const Route = createFileRoute("/_authed")({
  beforeLoad: async ({ location }) => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      throw redirect({ to: "/login", search: { next: location.href } });
    }
  },
  component: Outlet,
});
