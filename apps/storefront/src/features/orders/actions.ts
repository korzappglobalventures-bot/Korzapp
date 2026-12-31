"use server";

// Customer order actions. Inputs are validated BEFORE the RPC (order uuid, reason <= 200 chars).
// Raw database text is never shown: the stable error code is mapped to a translated message.
import { isLocale, type Locale } from "@korza/i18n";
import { redirect } from "next/navigation";
import { RpcError, callRpc } from "../../lib/rpc";
import { localePath } from "../catalog/paths";
import type { CancelOrderState, ChangeAddressState } from "./action-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CANCEL_REASON = 200; // same limit as api.cancel_my_order (0042)

const seqNow = () => Date.now();
const codeOf = (e: unknown): string => (e instanceof RpcError ? e.code : "network");
const fail = (code: string): CancelOrderState => ({ status: "error", code, seq: seqNow() });

/**
 * Cancels the signed-in customer's own order (`api.cancel_my_order`). On success, and on the two
 * refusals the customer must read on the order page itself (`invalid_state`, `refund_required`:
 * the cancel button is gone afterwards), redirects back to the order page with a flag the page
 * turns into a message. Anything else comes back as an inline error.
 */
export async function cancelOrder(
  _prev: CancelOrderState,
  formData: FormData,
): Promise<CancelOrderState> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const orderId = formData.get("order");
  if (typeof orderId !== "string" || !UUID.test(orderId)) return fail("invalid_input");

  const rawReason = formData.get("reason");
  let reason: string | null = null;
  if (typeof rawReason === "string") {
    const trimmed = rawReason.trim();
    if (trimmed.length > MAX_CANCEL_REASON) return fail("invalid_input");
    reason = trimmed.length > 0 ? trimmed : null;
  } else if (rawReason !== null) {
    return fail("invalid_input");
  }

  const orderPath = localePath(locale, `/orders/${orderId}`);
  let code: string | null = null;
  try {
    await callRpc("cancel_my_order", { p_order_id: orderId, p_reason: reason });
  } catch (e) {
    code = codeOf(e);
  }

  // redirect() throws, so it stays outside the try block
  if (code === null) redirect(`${orderPath}?cancelled=1`);
  if (code === "invalid_state" || code === "refund_required") {
    redirect(`${orderPath}?cancelError=${code}`);
  }
  if (code === "not_authenticated" || code === "forbidden" || code === "permission denied") {
    redirect(`${localePath(locale, "/login")}?next=${encodeURIComponent(orderPath)}`);
  }
  return fail(code);
}

const ADDRESS_ERRORS = [
  "not_authenticated",
  "invalid_input",
  "not_found",
  "invalid_state",
  "refund_in_progress",
  "already_changed",
  "same_address",
  "state_change_not_allowed",
  "address_too_far",
  "address_pin_needed",
];

/**
 * Changes the delivery address of the signed-in customer's own order, once, before dispatch
 * (`api.change_my_order_address`, migration 0059). Success redirects back with a flag the page turns
 * into a message. Every refusal comes back as a stable code the form maps to a translated message.
 */
export async function changeOrderAddress(
  _prev: ChangeAddressState,
  formData: FormData,
): Promise<ChangeAddressState> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const orderId = formData.get("order");
  const addressId = formData.get("address");
  const bad = (code: string): ChangeAddressState => ({ status: "error", code, seq: seqNow() });
  if (typeof orderId !== "string" || !UUID.test(orderId)) return bad("invalid_input");
  if (typeof addressId !== "string" || !UUID.test(addressId)) return bad("invalid_input");

  const orderPath = localePath(locale, `/orders/${orderId}`);
  let code: string | null = null;
  try {
    await callRpc("change_my_order_address", { p_order_id: orderId, p_address_id: addressId });
  } catch (e) {
    code = codeOf(e);
  }
  if (code === null) redirect(`${orderPath}?addressChanged=1`);
  if (code === "not_authenticated" || code === "forbidden" || code === "permission denied") {
    redirect(`${localePath(locale, "/login")}?next=${encodeURIComponent(orderPath)}`);
  }
  return bad(ADDRESS_ERRORS.includes(code) ? code : "generic");
}
