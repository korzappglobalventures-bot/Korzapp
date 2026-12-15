import { createBrowserClient } from "@supabase/ssr";
import { supabaseEnv } from "../env";

/**
 * Supabase client for the browser, signed in through the session cookie the server already set. Used only where the browser must talk to
 * Storage itself (a photo goes straight to its private bucket, never through a Server Action). Import it lazily (`await import`) from a
 * client component so pages that never upload do not carry it.
 */
export function createBrowserSupabase() {
  const { url, publishableKey } = supabaseEnv();
  return createBrowserClient(url, publishableKey);
}
