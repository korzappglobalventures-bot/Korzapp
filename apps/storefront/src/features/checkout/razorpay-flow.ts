// Pure helpers for the Razorpay pay page (no server-only, no DOM): shared by the client component, the server actions and the tests.
// RAZORPAY-PLAN S2. Nothing here touches card data: Checkout runs in Razorpay's own frame and returns three opaque strings.

/** The only script origin loaded, and only on /pay/{order} (never in the root layout). */
export const CHECKOUT_JS_URL = "https://checkout.razorpay.com/v1/checkout.js";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Razorpay ids are `order_`, `pay_` + alphanumerics; the signature is 64 hex characters. */
export const RZP_ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
export const RZP_PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
export const RZP_SIGNATURE = /^[0-9a-f]{64}$/i;

export type CheckoutResult = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

/** Reads the three success fields from any record-like source; null unless all three look right. */
export function parseCheckoutResult(src: { get(name: string): unknown }): CheckoutResult | null {
  const o = src.get("razorpay_order_id");
  const p = src.get("razorpay_payment_id");
  const s = src.get("razorpay_signature");
  if (typeof o !== "string" || !RZP_ORDER_ID.test(o)) return null;
  if (typeof p !== "string" || !RZP_PAYMENT_ID.test(p)) return null;
  if (typeof s !== "string" || !RZP_SIGNATURE.test(s)) return null;
  return { razorpay_order_id: o, razorpay_payment_id: p, razorpay_signature: s };
}

/**
 * Checkout's own countdown, in seconds. It must end BEFORE our reservation hold does, so a customer is never shown a live
 * payment form for items that were already released. Razorpay accepts 60 s or more; below that we do not open Checkout at all.
 * Returns null when there is no usable window.
 */
export function checkoutTimeoutSeconds(secondsLeft: number, marginSeconds: number): number | null {
  if (!Number.isFinite(secondsLeft) || !Number.isFinite(marginSeconds)) return null;
  const t = Math.floor(secondsLeft - Math.max(0, marginSeconds));
  return t >= 60 ? Math.min(t, 7200) : null;
}

export type PayView =
  | "idle"
  | "starting"
  | "open"
  | "verifying"
  | "pending"
  | "paid"
  | "late"
  | "failed"
  | "dismissed"
  | "expired"
  | "unavailable"
  | "error";

/** Server state names from api.get_payment_state, mapped to what the page does. */
export function viewForServerState(state: string): PayView {
  switch (state) {
    case "paid":
      return "paid";
    case "late":
      return "late";
    case "expired":
    case "cancelled":
      return "expired";
    case "awaiting":
    case "failed":
      return "idle";
    default:
      return "unavailable";
  }
}

export type CheckoutOptions = {
  key: string;
  order_id: string;
  name: string;
  description: string;
  timeout: number;
  handler: (r: CheckoutResult) => void;
  modal: { ondismiss: () => void; confirm_close: boolean };
  retry: { enabled: boolean };
  config?: { display: { language: "en" | "hi" } };
  callback_url?: string;
  redirect?: boolean;
  prefill?: { contact?: string };
  notes?: Record<string, string>;
  checkout_config_id?: string;
};

/**
 * The options passed to `new Razorpay(options)`. The amount and currency are NOT here: Razorpay takes them from OUR order, which the
 * server created from OUR database amount. `redirectUrl` switches to redirect mode (WebView, installed PWA): Razorpay then POSTs the result to
 * that URL instead of calling `handler`.
 */
export function buildCheckoutOptions(args: {
  keyId: string;
  razorpayOrderId: string;
  timeout: number;
  locale: "en" | "hi";
  shopName: string;
  description: string;
  onSuccess: (r: CheckoutResult) => void;
  onDismiss: () => void;
  redirectUrl?: string;
  checkoutConfigId?: string;
}): CheckoutOptions {
  return {
    key: args.keyId,
    order_id: args.razorpayOrderId,
    name: args.shopName,
    description: args.description,
    timeout: args.timeout,
    handler: args.onSuccess,
    modal: { ondismiss: args.onDismiss, confirm_close: true },
    retry: { enabled: true },
    config: { display: { language: args.locale } },
    ...(args.redirectUrl ? { callback_url: args.redirectUrl, redirect: true } : {}),
    // [UNVERIFIED] Razorpay's per-merchant checkout configuration id; sent only when staff set payments.checkout.methods.
    ...(args.checkoutConfigId ? { checkout_config_id: args.checkoutConfigId } : {}),
  };
}

/** True inside an Android WebView or an installed (standalone) PWA, where the popup checkout is unreliable: use redirect mode. */
export function prefersRedirectMode(ua: string, standalone: boolean): boolean {
  if (standalone) return true;
  return /\bwv\b|; wv\)|WebView|FBAN|FBAV|Instagram|Line\//i.test(ua);
}
