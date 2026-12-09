import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabaseEnv } from "../env";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers. Reads and writes the
 * session cookie through Next's cookie store. Call it only inside a request (it reads cookies(), so
 * under Cache Components the caller must sit behind a <Suspense> boundary, docs/RULES.md section 7).
 */
export async function createClient() {
  const cookieStore = await cookies();
  const { url, publishableKey } = supabaseEnv();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet)
            cookieStore.set(name, value, options);
        } catch {
          // Called from a Server Component, which cannot write cookies. Harmless: proxy.ts
          // refreshes the session on every request that needs one.
        }
      },
    },
  });
}
