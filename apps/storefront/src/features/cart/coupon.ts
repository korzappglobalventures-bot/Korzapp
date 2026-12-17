// Coupon helpers shared by the server (parsing, actions) and the client (messages). Pure: no server-only,
// no browser APIs. The browser never decides eligibility or computes a discount; it shows server numbers
// and maps the server's reason / error code to a sentence.

export const COUPON_REASONS = [
  "invalid",
  "min_order",
  "used_up",
  "first_order",
  "not_for_items",
  "coupons_off",
  "sign_in",
] as const;
export type CouponReason = (typeof COUPON_REASONS)[number];

/** The `coupon` object of checkout_preview / guest_cart_preview. */
export type CouponView = {
  code: string;
  applied: boolean;
  /** Applied by the platform on its own (no code typed): the customer cannot remove it. */
  auto: boolean;
  reason: CouponReason | null;
  discountPaise: number;
  /** Smallest order the coupon needs, when the server says; the reason is `min_order`. */
  minOrderPaise: number | null;
};

/** Codes api.apply_coupon (and the guest save) can raise that have their own sentence. */
export const COUPON_ERROR_CODES = [
  "coupon_invalid",
  "coupon_min_order",
  "coupon_used_up",
  "coupon_first_order",
  "coupon_not_for_items",
  "coupons_off",
  "too_many_attempts",
  "cart_empty",
  "not_authenticated",
  "invalid_input",
] as const;

const REASON_SET: ReadonlySet<string> = new Set(COUPON_REASONS);
const ERROR_SET: ReadonlySet<string> = new Set(COUPON_ERROR_CODES);

/** A reason the server sent, or `invalid` for anything this page does not know (never a blank message). */
export function normaliseReason(v: unknown): CouponReason | null {
  if (v == null) return null;
  return typeof v === "string" && REASON_SET.has(v) ? (v as CouponReason) : "invalid";
}

/**
 * The message key (inside the `checkout` namespace) for an unapplied coupon. `min_order` needs the
 * amount; when the server did not send it a sentence without a number is used. Every wording is
 * deliberately vague about whether a code exists ("This code can't be used").
 */
export function reasonMessageKey(reason: CouponReason, minOrderPaise: number | null): string {
  if (reason === "min_order" && (minOrderPaise === null || minOrderPaise <= 0))
    return "coupon.reason.min_order_unknown";
  return `coupon.reason.${reason}`;
}

/** The message key for an error code of apply / save / remove; unknown codes get the generic sentence. */
export function errorMessageKeyForCoupon(code: string): string {
  return ERROR_SET.has(code) ? `coupon.error.${code}` : "errors.generic";
}

/** The minimum order carried by `coupon_min_order` (DETAIL is a plain number string), or null. */
export function parseMinOrderDetail(detail: string | null): number | null {
  if (detail === null) return null;
  const s = detail.trim();
  if (!/^\d{1,12}$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

// the same rule as the table: pricing.coupon.code ~ '^[A-Z0-9]{4,20}$'
const CODE_FORMAT = /^[A-Z0-9]{4,20}$/;

/**
 * What the customer typed, cleaned for sending: trimmed, upper case. Returns null when it cannot be a
 * code (empty, too long, spaces or odd characters), so no request is spent on it; the caller shows the
 * same "This code can't be used" sentence the server would.
 */
export function normaliseCouponCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  if (!CODE_FORMAT.test(code)) return null;
  return code;
}

/** The `coupon` key of the preview; absent or null = no coupon. A malformed one is ignored, never breaks the cart. */
export function parseCoupon(v: unknown): CouponView | null {
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  if (typeof c["code"] !== "string" || c["code"] === "") return null;
  const applied = c["applied"] === true;
  const discount = c["discount_paise"];
  const min = c["min_order_paise"];
  return {
    code: c["code"],
    applied,
    auto: c["auto"] === true,
    reason: applied ? null : (normaliseReason(c["reason"]) ?? "invalid"),
    discountPaise:
      applied && typeof discount === "number" && Number.isFinite(discount) && discount > 0
        ? discount
        : 0,
    minOrderPaise: typeof min === "number" && Number.isFinite(min) && min > 0 ? min : null,
  };
}
