import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PayStateView } from "./razorpay-pay-client";
import type { PayView } from "./razorpay-flow";

vi.mock("./razorpay-actions", () => ({
  startRazorpayPayment: vi.fn(),
  confirmRazorpayPayment: vi.fn(),
  readPaymentState: vi.fn(),
}));

function render(view: PayView, locale: "en" | "hi" = "en", code: string | null = null) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <PayStateView
        view={view}
        code={code}
        locale={locale}
        orderId="11111111-1111-4111-8111-111111111111"
        orderNo="K-100"
        amountPaise={49900}
        onPay={() => {}}
        busy={false}
      />
    </NextIntlClientProvider>,
  );
}

describe("PayStateView", () => {
  it("shows the amount from the order and a polite status region in every state", () => {
    for (const v of [
      "idle",
      "starting",
      "open",
      "verifying",
      "pending",
      "paid",
      "late",
      "failed",
      "dismissed",
      "expired",
      "unavailable",
      "error",
    ] as PayView[]) {
      const html = render(v);
      expect(html).toContain("499");
      expect(html).toContain('aria-live="polite"');
      expect(html).toContain("secure window");
    }
  });
  it("offers Pay only where paying again is safe", () => {
    for (const v of ["idle", "failed", "dismissed", "error"] as PayView[])
      expect(render(v)).toContain("<button");
    for (const v of [
      "pending",
      "verifying",
      "paid",
      "late",
      "expired",
      "open",
      "starting",
    ] as PayView[])
      expect(render(v)).not.toContain("<button");
  });
  it("tells the customer not to pay twice while pending, and what a late payment means", () => {
    expect(render("pending")).toContain("Do not pay again");
    expect(render("late")).toContain("refunded");
    expect(render("expired")).toContain("released");
  });
  it("maps an error code to its own message and falls back to a generic one", () => {
    expect(render("error", "en", "prepaid_disabled")).toContain("paused");
    expect(render("error", "en", "totally_unknown")).toContain("Something went wrong");
  });
  it("renders in Hindi with no English leakage in the status text", () => {
    const html = render("pending", "hi");
    expect(html).toContain("दोबारा भुगतान न करें");
    expect(html).not.toContain("Do not pay again");
  });
  it("never renders a card input", () => {
    expect(render("idle")).not.toMatch(/<input/);
  });
});
