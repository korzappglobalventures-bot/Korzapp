"use server";

// Wishlist Server Actions. They run with the signed-in cookie client and call only api.wishlist_* and the cart RPCs.
// Inputs are validated BEFORE any RPC (uuid shapes, bounded lists). Raw database text is never returned: only a stable code.
import { isLocale, type Locale } from "@korza/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { withSignIn } from "../../lib/auth-guard";
import { callRpc, isAuthError, RpcError } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { localePath } from "../catalog/paths";
import { runBuyAgainDetailed, type OrderLineIn } from "../orders/buy-again-core";
import { setBuyAgainNote, signedInPort } from "../orders/buy-again-server";
import { getSavedProductIds } from "./api";
import type { SetSavedResult } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_MOVE = 60; // one page of the list (the RPC's page maximum)

/** Heart hydration: which products are saved. Signed-out visitors get `signedIn: false` and no RPC call. */
export async function loadSavedIds(): Promise<{ signedIn: boolean; ids: string[] }> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return { signedIn: false, ids: [] };
  try {
    return { signedIn: true, ids: await getSavedProductIds() };
  } catch (e) {
    if (isAuthError(e)) return { signedIn: false, ids: [] };
    return { signedIn: true, ids: [] };
  }
}

/** The heart: save or unsave one product. */
export async function setSaved(productId: string, saved: boolean): Promise<SetSavedResult> {
  if (typeof productId !== "string" || !UUID.test(productId) || typeof saved !== "boolean") {
    return { status: "error", code: "invalid_input" };
  }
  try {
    if (saved) await callRpc("wishlist_add", { p_product_id: productId });
    else await callRpc("wishlist_remove", { p_product_id: productId });
    return { status: "ok" };
  } catch (e) {
    if (isAuthError(e)) return { status: "signed_out" };
    return { status: "error", code: e instanceof RpcError ? e.code : "network" };
  }
}

function localeOf(formData: FormData): Locale {
  const raw = formData.get("locale");
  return isLocale(raw) ? raw : "en";
}

/** /account/wishlist: remove one item (works for a product that is no longer for sale). */
export async function removeFromWishlist(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  const product = formData.get("product");
  if (typeof product === "string" && UUID.test(product)) {
    await withSignIn(locale, "/account/wishlist", () =>
      callRpc("wishlist_remove", { p_product_id: product }),
    );
  }
  refresh();
}

/**
 * /account/wishlist: move one item, or every available item shown, to the cart. The fields `product`, `sku` and `title`
 * repeat in step (one triple per item). The SKU is only a request: it goes through the cart's own add path and the live
 * preview, exactly like "Buy again", so an out-of-stock or no-longer-sold item is NOT added and says why. Only the items
 * that really landed in the cart are removed from the list; the rest stay. The result goes in the same short-lived note
 * that /cart already shows for "Buy again".
 */
export async function moveToCart(formData: FormData): Promise<void> {
  const locale = localeOf(formData);
  const products = formData.getAll("product");
  const skus = formData.getAll("sku");
  const titles = formData.getAll("title");
  const n = products.length;
  if (n === 0 || n > MAX_MOVE || skus.length !== n || titles.length !== n)
    redirect(localePath(locale, "/account/wishlist"));

  const lines: OrderLineIn[] = [];
  const productOfSku = new Map<string, string>();
  for (let i = 0; i < n; i++) {
    const p = products[i];
    const s = skus[i];
    const t = titles[i];
    if (typeof p !== "string" || !UUID.test(p) || typeof s !== "string" || !UUID.test(s)) continue;
    lines.push({
      skuId: s,
      title: typeof t === "string" ? t.slice(0, 120) : "",
      variant: null,
      qty: 1,
    });
    productOfSku.set(s, p);
  }
  if (lines.length === 0) redirect(localePath(locale, "/account/wishlist"));

  const { note, keptSkuIds } = await withSignIn(locale, "/account/wishlist", () =>
    runBuyAgainDetailed(lines, signedInPort),
  );
  for (const sku of keptSkuIds) {
    const product = productOfSku.get(sku);
    if (!product) continue;
    try {
      await callRpc("wishlist_remove", { p_product_id: product });
    } catch {
      // it is in the cart; a leftover heart is harmless and can be removed by hand
    }
  }
  await setBuyAgainNote({ ...note, source: "wishlist" });
  redirect(localePath(locale, "/cart"));
}
