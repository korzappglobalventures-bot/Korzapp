import { env } from "../../lib/env";
import { supabase } from "../../lib/supabase";

/**
 * After a banner or collection is saved, ask the storefront to drop its cached home page so the change shows at once instead of
 * after the cache minute. Best effort and silent: if the address is not set, the storefront is down or the call is refused, the
 * save still stands and the home page simply catches up on its own within about a minute. The storefront checks that the caller
 * holds cms.edit (it forwards this session's token to the database), so no secret is kept here.
 */
export async function refreshStorefrontHome(): Promise<void> {
  const base = env.storefrontUrl.replace(/\/+$/, "");
  if (!base) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch(`${base}/api/revalidate-home`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      keepalive: true,
    });
  } catch {
    // the home page catches up on its own
  }
}
