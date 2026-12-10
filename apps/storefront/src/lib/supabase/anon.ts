import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "../env";

/**
 * Cookie-less, session-less Supabase client for PUBLIC catalogue reads. It never touches
 * cookies() or headers(), so what it fetches is identical for every visitor and can sit inside a
 * `use cache` function and be shared (docs/RULES.md section 9, docs/05-system-design.md 8.1).
 * Never use it for anything that needs the signed-in user.
 */
export function createAnonClient() {
  const { url, publishableKey } = supabaseEnv();
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
