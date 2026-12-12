import { describe, expect, it } from "vitest";
import { DISMISS_MS, isDismissed, isIos, isQuietPath } from "./install-policy";

describe("isQuietPath", () => {
  it.each(["/cart", "/checkout", "/orders", "/orders/123", "/pay/9", "/hi/cart", "/hi/orders/1"])(
    "hides on %s",
    (p) => expect(isQuietPath(p)).toBe(true),
  );
  it.each(["/", "/hi", "/p/rice", "/c/staples", "/search", "/hi/search", "/cartridge"])(
    "allows on %s",
    (p) => expect(isQuietPath(p)).toBe(false),
  );
});

describe("isDismissed", () => {
  const now = 1_800_000_000_000;
  it("honours a dismissal for 30 days", () => {
    expect(isDismissed(String(now - 1000), now)).toBe(true);
    expect(isDismissed(String(now - DISMISS_MS + 1), now)).toBe(true);
    expect(isDismissed(String(now - DISMISS_MS), now)).toBe(false);
  });
  it("treats missing, garbage or future values as not dismissed", () => {
    expect(isDismissed(null, now)).toBe(false);
    expect(isDismissed("abc", now)).toBe(false);
    expect(isDismissed(String(now + 5000), now)).toBe(false);
  });
});

describe("isIos", () => {
  it("detects iPhone and iPad", () => {
    expect(isIos("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isIos("Mozilla/5.0 (Linux; Android 14) Chrome/120")).toBe(false);
  });
});
