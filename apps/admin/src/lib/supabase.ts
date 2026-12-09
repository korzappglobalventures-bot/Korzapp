import { createClient } from "@supabase/supabase-js";
import { env } from "./env";

// Browser-only SPA: the session lives in localStorage and is refreshed automatically. Every
// request still runs under RLS with the user's JWT; the UI guard is convenience, not security.
export const supabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storage: window.localStorage,
  },
});
