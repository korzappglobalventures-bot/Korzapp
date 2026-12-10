"use server";

// Cart Server Actions. They run on the server with the signed-in cookie client; inputs are
// validated BEFORE any RPC (sku uuid, qty integer 1..20). Raw database text is never shown: the
// stable error code is returned and the client maps it to a translated message.
import { isLocale, type Locale } from "@korza/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { callRpc, rec, num, RpcError } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { localePath, productPath } from "../catalog/paths";
import type { AddToCartState, CartActionState } from "./action-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/;
const MAX_QTY = 20; // [TBD] same limit as the cart_item CHECK in the database

function parseQty(v: FormDataEntryValue | null): number | null {
  if (typeof v !== "string" || !/^\d{1,3}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_QTY ? n : null;
}
function parseUuid(v: FormDataEntryValue | null): string | null {
  return typeof v === "string" && UUID.test(v) ? v : null;
}
function parseLocale(v: FormDataEntryValue | null): Locale {
  return isLocale(v) ? v : "en";
}
function codeOf(e: unknown): string {
  return e instanceof RpcError ? e.code : "network";
}
async function signedIn(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return !!data?.claims;
}
const seqNow = () => Date.now();

/** Product page: add one SKU. Signed-out visitors are sent to sign in and back to the product. */
export async function addToCart(
  _prev: AddToCartState,
  formData: FormData,
): Promise<AddToCartState> {
  const locale = parseLocale(formData.get("locale"));
  const slug = formData.get("slug");
  const sku = parseUuid(formData.get("sku"));
  const qty = parseQty(formData.get("qty"));
  if (!sku || qty === null) return { status: "error", code: "invalid_input", seq: seqNow() };

  if (!(await signedIn())) {
    const back =
      typeof slug === "string" && SLUG.test(slug)
        ? productPath(locale, slug)
        : localePath(locale, "/");
    redirect(`${localePath(locale, "/login")}?next=${encodeURIComponent(back)}`);
  }

  try {
    const res = rec(await callRpc("add_item", { p_sku_id: sku, p_qty: qty }), "add_item response");
    refresh(); // re-render uncached parts (the header cart count)
    return { status: "ok", qty: num(res["qty"], "qty"), seq: seqNow() };
  } catch (e) {
    return { status: "error", code: codeOf(e), seq: seqNow() };
  }
}

/** /cart: one action for every cart mutation, selected by the `intent` field. */
export async function cartAction(
  _prev: CartActionState,
  formData: FormData,
): Promise<CartActionState> {
  const intent = formData.get("intent");
  try {
    if (intent === "set") {
      const item = parseUuid(formData.get("item"));
      const qty = parseQty(formData.get("qty"));
      if (!item || qty === null) return { status: "error", code: "invalid_input", seq: seqNow() };
      await callRpc("update_item_qty", { p_item_id: item, p_qty: qty });
      refresh();
      return { status: "ok", message: "updated", seq: seqNow() };
    }
    if (intent === "remove") {
      const item = parseUuid(formData.get("item"));
      if (!item) return { status: "error", code: "invalid_input", seq: seqNow() };
      await callRpc("remove_item", { p_item_id: item });
      refresh();
      return { status: "ok", message: "updated", seq: seqNow() };
    }
    if (intent === "clear") {
      await callRpc("clear_cart");
      refresh();
      return { status: "ok", message: "cleared", seq: seqNow() };
    }
    return { status: "error", code: "invalid_input", seq: seqNow() };
  } catch (e) {
    return { status: "error", code: codeOf(e), seq: seqNow() };
  }
}
