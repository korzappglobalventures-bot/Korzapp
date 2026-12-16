import { formatPaise } from "@korza/shared";
import type { Coupon } from "./schema";
import { bpsToPercent } from "./model";

/** "10% off (up to ₹50)" or "₹100 off", from the coupon's own numbers. The words come from the caller's translator. */
export function offerParts(c: Coupon, locale: "en" | "hi") {
  return {
    off:
      c.kind === "percent"
        ? { kind: "percent" as const, value: bpsToPercent(c.value_bps) }
        : { kind: "flat" as const, value: formatPaise(c.value_paise ?? 0, locale) },
    cap:
      c.kind === "percent" && c.max_discount_paise
        ? formatPaise(c.max_discount_paise, locale)
        : null,
  };
}
