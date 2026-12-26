"use server";

// Cart Server Actions. They run on the server with the signed-in cookie client; inputs are
// validated BEFORE any RPC (sku uuid, qty integer 1..20). Raw database text is never shown: the
// stable error code is returned and the client maps it to a translated message.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { arr, callRpc, rec, num, RpcError } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import type { AddToCartState, CartActionState } from "./action-types";
import { parseCustomisationInput } from "./customisation";
import { ensureGuestToken, readGuestToken } from "./guest";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_QTY = 20; // [TBD] same limit as the cart_item CHECK in the database

function parseQty(v: FormDataEntryValue | null): number | null {
  if (typeof v !== "string" || !/^\d{1,3}$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= MAX_QTY ? n : null;
}
function parseUuid(v: FormDataEntryValue | null): string | null {
  return typeof v === "string" && UUID.test(v) ? v : null;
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

/**
 * Product page: add one SKU. Signed-out visitors get a guest cart (merged into their account at sign-in).
 * "Buy now" (the phone buy bar) sends `intent=buy`: the same add, then straight on to checkout (which sends a signed-out
 * visitor to sign in first and merges the guest cart there). A failed add stays on the page with its message.
 */
export async function addToCart(
  _prev: AddToCartState,
  formData: FormData,
): Promise<AddToCartState> {
  const sku = parseUuid(formData.get("sku"));
  const qty = parseQty(formData.get("qty"));
  // customisation values (0083): shape-checked here, validated against the live fields by the database
  const customisation = parseCustomisationInput(formData.get("customisation"));
  if (!sku || qty === null || customisation === null)
    return { status: "error", code: "invalid_input", seq: seqNow() };

  let added: AddToCartState;
  try {
    const res = (await signedIn())
      ? rec(
          await callRpc("add_item", { p_sku_id: sku, p_qty: qty, p_customisation: customisation }),
          "add_item response",
        )
      : rec(
          await callRpc("guest_add_item", {
            p_token: await ensureGuestToken(),
            p_sku_id: sku,
            p_qty: qty,
            p_customisation: customisation,
          }),
          "guest_add_item response",
        );
    refresh(); // re-render uncached parts (the header cart count)
    added = { status: "ok", qty: num(res["qty"], "qty"), seq: seqNow() };
  } catch (e) {
    return { status: "error", code: codeOf(e), seq: seqNow() };
  }
  // redirect() throws, so it runs outside the try above.
  if (formData.get("intent") === "buy") {
    redirect(formData.get("locale") === "hi" ? "/hi/checkout" : "/checkout");
  }
  return added;
}

/** /cart: one action for every cart mutation, selected by the `intent` field. */
export async function cartAction(
  _prev: CartActionState,
  formData: FormData,
): Promise<CartActionState> {
  const intent = formData.get("intent");
  try {
    if (!(await signedIn())) return await guestCartAction(intent, formData);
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

/** The same /cart intents for a signed-out visitor, on the guest cart of this browser. */
async function guestCartAction(
  intent: FormDataEntryValue | null,
  formData: FormData,
): Promise<CartActionState> {
  const token = await readGuestToken();
  if (!token) return { status: "error", code: "not_found", seq: seqNow() };
  if (intent === "set") {
    const item = parseUuid(formData.get("item"));
    const qty = parseQty(formData.get("qty"));
    if (!item || qty === null) return { status: "error", code: "invalid_input", seq: seqNow() };
    await callRpc("guest_update_item_qty", { p_token: token, p_item_id: item, p_qty: qty });
    refresh();
    return { status: "ok", message: "updated", seq: seqNow() };
  }
  if (intent === "remove") {
    const item = parseUuid(formData.get("item"));
    if (!item) return { status: "error", code: "invalid_input", seq: seqNow() };
    await callRpc("guest_remove_item", { p_token: token, p_item_id: item });
    refresh();
    return { status: "ok", message: "updated", seq: seqNow() };
  }
  if (intent === "clear") {
    // No bulk RPC for guests: remove the lines one by one from the live cart.
    const preview = rec(await callRpc("guest_cart_preview", { p_token: token }), "preview");
    for (const l of arr(preview["lines"], "preview.lines")) {
      const id = rec(l, "preview line")["item_id"];
      if (typeof id === "string" && UUID.test(id)) {
        await callRpc("guest_remove_item", { p_token: token, p_item_id: id });
      }
    }
    refresh();
    return { status: "ok", message: "cleared", seq: seqNow() };
  }
  return { status: "error", code: "invalid_input", seq: seqNow() };
}
