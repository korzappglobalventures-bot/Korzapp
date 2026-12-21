import { describe, expect, it, vi } from "vitest";
import { razorpayPayCsp } from "./razorpay-csp";
import {
  buildCheckoutOptions,
  checkoutTimeoutSeconds,
  parseCheckoutResult,
  prefersRedirectMode,
  viewForServerState,
} from "./razorpay-flow";

const good = {
  razorpay_order_id: "order_ABC123def456",
  razorpay_payment_id: "pay_XYZ789ghi012",
  razorpay_signature: "a".repeat(64),
};
const src = (o: Record<string, unknown>) => ({ get: (k: string) => o[k] });

describe("checkoutTimeoutSeconds", () => {
  it("ends before the reservation hold and never goes below Razorpay's 60 s minimum", () => {
    expect(checkoutTimeoutSeconds(900, 60)).toBe(840);
    expect(checkoutTimeoutSeconds(120, 60)).toBe(60);
    expect(checkoutTimeoutSeconds(119, 60)).toBeNull();
    expect(checkoutTimeoutSeconds(30, 60)).toBeNull();
    expect(checkoutTimeoutSeconds(0, 60)).toBeNull();
    expect(checkoutTimeoutSeconds(Number.NaN, 60)).toBeNull();
    expect(checkoutTimeoutSeconds(100000, 0)).toBe(7200);
    expect(checkoutTimeoutSeconds(900, -5)).toBe(900);
  });
});

describe("parseCheckoutResult", () => {
  it("accepts only the three well-formed fields", () => {
    expect(parseCheckoutResult(src(good))).toEqual(good);
    expect(parseCheckoutResult(src({ ...good, razorpay_signature: "zz" }))).toBeNull();
    expect(parseCheckoutResult(src({ ...good, razorpay_order_id: "x_1" }))).toBeNull();
    expect(parseCheckoutResult(src({ ...good, razorpay_payment_id: undefined }))).toBeNull();
    expect(parseCheckoutResult(src({ ...good, razorpay_payment_id: "pay_<script>" }))).toBeNull();
  });
});

describe("buildCheckoutOptions", () => {
  const base = {
    keyId: "rzp_test_AAAAAA",
    razorpayOrderId: "order_ABC123def456",
    timeout: 840,
    locale: "hi" as const,
    shopName: "Korzapp",
    description: "Order K-1",
    onSuccess: vi.fn(),
    onDismiss: vi.fn(),
  };
  it("carries no amount, no card field and no secret; the order id and the timeout come from the server", () => {
    const o = buildCheckoutOptions(base);
    expect(o.order_id).toBe("order_ABC123def456");
    expect(o.timeout).toBe(840);
    expect(o.config?.display.language).toBe("hi");
    expect(o.retry.enabled).toBe(true);
    expect(o.modal.confirm_close).toBe(true);
    expect(Object.keys(o)).not.toContain("amount");
    expect(JSON.stringify(o)).not.toMatch(/secret|card/i);
    expect(o.redirect).toBeUndefined();
    expect(o.checkout_config_id).toBeUndefined();
  });
  it("redirect mode sets callback_url and redirect together", () => {
    const o = buildCheckoutOptions({
      ...base,
      redirectUrl: "https://shop.example/razorpay-callback/x",
    });
    expect(o.redirect).toBe(true);
    expect(o.callback_url).toBe("https://shop.example/razorpay-callback/x");
  });
  it("sends the checkout config id only when set", () => {
    expect(buildCheckoutOptions({ ...base, checkoutConfigId: "cfg_1" }).checkout_config_id).toBe(
      "cfg_1",
    );
  });
});

describe("viewForServerState / prefersRedirectMode", () => {
  it("maps every server state", () => {
    expect(viewForServerState("paid")).toBe("paid");
    expect(viewForServerState("late")).toBe("late");
    expect(viewForServerState("expired")).toBe("expired");
    expect(viewForServerState("cancelled")).toBe("expired");
    expect(viewForServerState("awaiting")).toBe("idle");
    expect(viewForServerState("failed")).toBe("idle");
    expect(viewForServerState("no_intent")).toBe("unavailable");
  });
  it("uses redirect mode in a WebView or an installed PWA", () => {
    expect(prefersRedirectMode("Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit", false)).toBe(
      true,
    );
    expect(prefersRedirectMode("Mozilla/5.0 (Windows NT 10.0) Chrome/120", true)).toBe(true);
    expect(prefersRedirectMode("Mozilla/5.0 (Windows NT 10.0) Chrome/120", false)).toBe(false);
  });
});

describe("pay page CSP (report-only)", () => {
  it("names only Razorpay and Supabase origins and no wildcard script source", () => {
    const csp = razorpayPayCsp();
    expect(csp).toContain("https://checkout.razorpay.com");
    expect(csp).not.toMatch(/script-src[^;]*\*/);
    expect(csp).not.toContain("http://");
  });
});
