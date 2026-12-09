import { createClient } from "@supabase/supabase-js";
import { env } from "./env";

// Browser client with the publishable key only; RLS is the access control (docs/RULES.md).
// The SPA has no server, so the session lives in localStorage and is refreshed automatically.
export const supabase = createClient(env.supabaseUrl, env.supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    storage: window.localStorage,
  },
});
