"use server";

// Recently-viewed Server Actions. They call only api.record_product_view / api.clear_recently_viewed with the signed-in
// cookie client. Input is validated before any RPC; nothing is returned to the browser that could carry database text.
import { refresh } from "next/cache";
import { callRpc } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fire-and-forget from the product page. A signed-out visitor, a bad id or any failure is a silent no-op. */
export async function recordProductView(productId: string): Promise<void> {
  if (typeof productId !== "string" || !UUID.test(productId)) return;
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getClaims();
    if (!data?.claims) return;
    await callRpc("record_product_view", { p_product_id: productId });
  } catch {
    // history is a nicety; never surface an error for it
  }
}

/** The "Clear history" button: deletes the customer's history and re-renders the rail (which then disappears). */
export async function clearRecentlyViewed(): Promise<void> {
  try {
    await callRpc("clear_recently_viewed");
  } catch {
    // signed out or a transient failure: the rail simply stays as it was
  }
  refresh();
}
