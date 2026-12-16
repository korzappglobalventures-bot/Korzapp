// Stable error codes raised by the cart / order RPCs (supabase/migrations 0030-0032) mapped to
// message keys in the `checkout` namespace (`errors.<code>`). Unknown codes fall back to `generic`.
// Every message says what happened and what to do next (docs/DESIGN.md 3.3).
export const KNOWN_ERROR_CODES = [
  "network",
  "forbidden",
  "not_authenticated",
  "invalid_input",
  "qty_limit",
  "rate_limited",
  "cart_full",
  "not_found",
  "unavailable",
  "out_of_stock",
  "cart_empty",
  "price_changed",
  "coupon_unavailable",
  "cod_not_available",
  "interstate_not_allowed",
  "commission_rate_missing",
  "seller_tax_id_missing",
  "delivery_mode_unavailable",
  "delivery_choice_invalid",
  "delivery_slot_invalid",
  "idempotency_conflict",
  "request_in_progress",
  "checkout_disabled",
  "payment_method_not_supported",
  "address_required",
  "address_not_found",
  "address_limit",
  "invalid_phone",
  "invalid_pincode",
  "invalid_state",
  "reservation_expired",
  "invalid_state",
  "order_no_generation_failed",
  "dev_only",
  "no_payment_intent",
  "order_expired",
  "provider_not_supported",
  "customisation_required",
  "customisation_too_long",
  "customisation_invalid_choice",
  "customisation_unknown_field",
  "customisation_invalid_value",
  "customisation_type_unsupported",
] as const;

export function errorMessageKey(code: string): string {
  return (KNOWN_ERROR_CODES as readonly string[]).includes(code)
    ? `errors.${code}`
    : "errors.generic";
}
