"use server";

// Place an order. Flow (docs/05-system-design.md section 28):
//   1. validate inputs (idempotency key uuid, expected total integer paise, locale, payment method)
//   2. api.place_order(key, 'cod' | 'prepaid', address_id, expected_total)   -- reserves stock, converts the cart
//   COD:     3. api.confirm_cod_order(order_id)  -- M1 skeleton confirmation; 4. redirect to /orders/{id}?placed=1
//   PREPAID: 3. api.create_payment_intent(order_id, key)  -- mock provider; 4. redirect to /pay/{id} (test payment page)
//            Prepaid is offered only while PAYMENTS_MOCK_ENABLED=1 (server env); otherwise it is refused here.
// Idempotency: the client keeps ONE key per checkout attempt (and per expected total). A double
// click or a retry after a lost response re-sends the SAME key, so the database replays the first
// result instead of placing a second order. If step 3 fails after step 2 succeeded, the retry
// replays step 2 (same key) and runs step 3 again.
import { isLocale, type Locale } from "@korza/i18n";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { callRpc, num, rec, RpcError, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import type { PlaceOrderState } from "../cart/action-types";
import { localePath } from "../catalog/paths";
import { onlinePaymentMode } from "./payment-options";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const seqNow = () => Date.now();

function err(
  code: string,
  extra: Partial<Extract<PlaceOrderState, { status: "error" }>> = {},
): PlaceOrderState {
  return { status: "error", code, seq: seqNow(), ...extra };
}

/** The live total from a price_changed or coupon_unavailable failure: DETAIL says "live total is N"; else re-read the preview. */
async function liveTotal(e: RpcError): Promise<number | undefined> {
  const m = e.detail?.match(/live total is (\d{1,15})/);
  if (m?.[1]) return Number(m[1]);
  try {
    const p = rec(await callRpc("checkout_preview"), "preview");
    return num(rec(p["totals"], "totals")["total_paise"], "total_paise");
  } catch {
    return undefined;
  }
}

export async function placeOrder(
  _prev: PlaceOrderState,
  formData: FormData,
): Promise<PlaceOrderState> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const key = formData.get("key");
  const expectedRaw = formData.get("expectedTotal");
  if (
    typeof key !== "string" ||
    !UUID.test(key) ||
    typeof expectedRaw !== "string" ||
    !/^\d{1,15}$/.test(expectedRaw)
  ) {
    return err("invalid_input");
  }
  const expectedTotal = Number(expectedRaw);
  const addressId = formData.get("addressId");
  if (typeof addressId !== "string" || !UUID.test(addressId)) return err("address_required");

  // The customer's delivery choice per shop (migration 0109): an object keyed by seller id. The database validates
  // it strictly; here only "is it JSON, an object, and not huge" so a broken form field never reaches the RPC.
  let delivery: Record<string, unknown> | undefined;
  const deliveryRaw = formData.get("delivery");
  if (typeof deliveryRaw === "string" && deliveryRaw !== "") {
    if (deliveryRaw.length > 2048) return err("invalid_input");
    try {
      const parsed: unknown = JSON.parse(deliveryRaw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
        return err("invalid_input");
      delivery = parsed as Record<string, unknown>;
    } catch {
      return err("invalid_input");
    }
  }

  const prepaid = formData.get("payment") === "prepaid";
  if (prepaid && (await onlinePaymentMode()) === null) return err("payment_method_not_supported");

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims)
    redirect(
      `${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, "/checkout"))}`,
    );

  let orderId: string;
  try {
    const placed = rec(
      await callRpc("place_order", {
        p_idempotency_key: key,
        p_payment_method: prepaid ? "prepaid" : "cod",
        p_address_id: addressId, // the address chosen in checkout section 1 (the database checks it is the caller's)
        p_expected_total_paise: expectedTotal,
        ...(delivery ? { p_delivery: delivery } : {}), // omitted = every shop on its recommended option
      }),
      "place_order response",
    );
    orderId = str(placed["order_id"], "order_id");
  } catch (e) {
    // price_changed: a price moved. coupon_unavailable: the coupon stopped applying between the preview and the order.
    // Both send the customer back with the live total; the page re-renders so the break-up and the coupon box are fresh.
    if (e instanceof RpcError && (e.code === "price_changed" || e.code === "coupon_unavailable")) {
      const newTotalPaise = await liveTotal(e);
      refresh();
      return err(e.code, newTotalPaise === undefined ? {} : { newTotalPaise });
    }
    return err(e instanceof RpcError ? e.code : "network");
  }

  if (prepaid) {
    try {
      // Same key family as the order: a retry after a lost response replays place_order, then this call again.
      await callRpc("create_payment_intent", {
        p_order_id: orderId,
        p_idempotency_key: `pi-${key}`,
      });
    } catch (e) {
      return err(e instanceof RpcError ? e.code : "network", { orderId });
    }
    redirect(localePath(locale, `/pay/${orderId}`));
  }

  try {
    // M1 SKELETON: replace with the WhatsApp/OTP confirmation step (PRD 5.3)
    await callRpc("confirm_cod_order", { p_order_id: orderId });
  } catch (e) {
    return err(e instanceof RpcError ? e.code : "network", { orderId });
  }

  redirect(`${localePath(locale, `/orders/${orderId}`)}?placed=1`);
}
