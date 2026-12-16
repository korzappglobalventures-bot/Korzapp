import { catalogues } from "@korza/i18n";
import { describe, expect, it } from "vitest";
import {
  COUPON_ERROR_CODES,
  COUPON_REASONS,
  errorMessageKeyForCoupon,
  normaliseCouponCode,
  normaliseReason,
  parseCoupon,
  parseMinOrderDetail,
  reasonMessageKey,
} from "./coupon";
import { errorMessageKey } from "./errors";

type Tree = { [k: string]: string | Tree };
function has(locale: "en" | "hi", path: string): boolean {
  let cur: string | Tree | undefined = (catalogues[locale] as unknown as { checkout: Tree })
    .checkout;
  for (const part of path.split(".")) {
    if (typeof cur !== "object" || cur === undefined) return false;
    cur = cur[part];
  }
  return typeof cur === "string";
}

describe("coupon reason and error mapping", () => {
  it("maps every reason to a sentence in en and hi", () => {
    for (const r of COUPON_REASONS) {
      const key = reasonMessageKey(r, 50000);
      expect(has("en", key), key).toBe(true);
      expect(has("hi", key), key).toBe(true);
    }
  });

  it("maps every apply error code to a sentence in en and hi", () => {
    for (const c of COUPON_ERROR_CODES) {
      const key = errorMessageKeyForCoupon(c);
      expect(key).toBe(`coupon.error.${c}`);
      expect(has("en", key), key).toBe(true);
      expect(has("hi", key), key).toBe(true);
    }
  });

  it("uses the sentence without a number when the minimum order is unknown", () => {
    expect(reasonMessageKey("min_order", null)).toBe("coupon.reason.min_order_unknown");
    expect(reasonMessageKey("min_order", 0)).toBe("coupon.reason.min_order_unknown");
    expect(reasonMessageKey("min_order", 50000)).toBe("coupon.reason.min_order");
  });

  it("falls back to the generic sentence for an unknown code, never raw text", () => {
    expect(errorMessageKeyForCoupon("select * from coupons")).toBe("errors.generic");
    expect(errorMessageKeyForCoupon("network")).toBe("errors.generic");
  });

  it("knows the order error coupon_unavailable", () => {
    const key = errorMessageKey("coupon_unavailable");
    expect(key).toBe("errors.coupon_unavailable");
    expect(has("en", key)).toBe(true);
    expect(has("hi", key)).toBe(true);
  });

  it("never says whether a code exists in the generic invalid wording", () => {
    const en = (catalogues.en as unknown as { checkout: { coupon: { reason: Tree } } }).checkout
      .coupon.reason["invalid"];
    expect(en).toBe("This code can't be used.");
  });
});

describe("coupon input and server shapes", () => {
  it("cleans a typed code and refuses what cannot be one", () => {
    expect(normaliseCouponCode("  save10 ")).toBe("SAVE10");
    expect(normaliseCouponCode("DIWALI2026")).toBe("DIWALI2026");
    expect(normaliseCouponCode("DIWALI-2026")).toBeNull();
    expect(normaliseCouponCode("AB1")).toBeNull();
    expect(normaliseCouponCode("")).toBeNull();
    expect(normaliseCouponCode("   ")).toBeNull();
    expect(normaliseCouponCode("SAVE 10")).toBeNull();
    expect(normaliseCouponCode("A".repeat(21))).toBeNull();
    expect(normaliseCouponCode("x'; drop")).toBeNull();
    expect(normaliseCouponCode(null)).toBeNull();
  });

  it("reads the minimum order from the error detail", () => {
    expect(parseMinOrderDetail("50000")).toBe(50000);
    expect(parseMinOrderDetail(" 50000 ")).toBe(50000);
    expect(parseMinOrderDetail("minimum is 500")).toBeNull();
    expect(parseMinOrderDetail("0")).toBeNull();
    expect(parseMinOrderDetail(null)).toBeNull();
  });

  it("parses the preview coupon and ignores a malformed one", () => {
    expect(parseCoupon(null)).toBeNull();
    expect(parseCoupon(undefined)).toBeNull();
    expect(parseCoupon("SAVE10")).toBeNull();
    expect(parseCoupon({ applied: true })).toBeNull();
    expect(
      parseCoupon({
        code: "SAVE10",
        applied: true,
        auto: false,
        reason: null,
        discount_paise: 12345,
        min_order_paise: null,
      }),
    ).toEqual({
      code: "SAVE10",
      applied: true,
      auto: false,
      reason: null,
      discountPaise: 12345,
      minOrderPaise: null,
    });
    const refused = parseCoupon({
      code: "BIG",
      applied: false,
      auto: false,
      reason: "min_order",
      discount_paise: 999,
      min_order_paise: 50000,
    });
    expect(refused).toMatchObject({ applied: false, reason: "min_order", discountPaise: 0 });
    expect(refused?.minOrderPaise).toBe(50000);
  });

  it("turns an unknown reason into invalid", () => {
    expect(normaliseReason("something_new")).toBe("invalid");
    expect(normaliseReason(null)).toBeNull();
    expect(parseCoupon({ code: "X", applied: false, reason: "weird" })?.reason).toBe("invalid");
  });
});
