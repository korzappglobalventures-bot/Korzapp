import { NextIntlClientProvider, createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getMessages } from "@korza/i18n";

vi.mock("./destination-actions", () => ({ saveRefundDestination: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { RefundDestinationPanel } from "./destination-panel";
import type { RefundDestination } from "./destination";

const RETURN = "12360000-0000-4000-8000-000000000001";
const tFor = (locale: "en" | "hi") =>
  createTranslator({ locale, messages: getMessages(locale, ["returns"]), namespace: "returns" });
function render(locale: "en" | "hi", d: RefundDestination | null): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: getMessages(locale, ["returns"]),
      children: createElement(RefundDestinationPanel, {
        returnId: RETURN,
        d,
        t: tFor(locale),
        locale,
      }),
    }),
  );
}
const base = {
  applies: true as const,
  canSet: true,
  kind: null,
  last4: null,
  ifsc: null,
  holderName: null,
  changesLeft: 5,
  refund: null,
};

describe("RefundDestinationPanel", () => {
  it("shows nothing for a prepaid return, a closed one, or a failed read", () => {
    expect(render("en", { applies: false })).toBe("");
    expect(render("en", { ...base, state: "closed", canSet: false })).toBe("");
    expect(render("en", null)).toBe("");
  });
  it("only says what comes next before the check has passed", () => {
    const html = render("en", { ...base, state: "not_yet", canSet: false });
    expect(html).toContain("Where to send your refund");
    expect(html).toContain("once the shop has checked the item");
    expect(html).not.toContain("<form");
  });
  it("asks for a UPI id or a bank account once it is needed, with each value typed twice", () => {
    const html = render("en", { ...base, state: "needed" });
    expect(html).toContain("<form");
    expect(html).toContain("A UPI id");
    expect(html).toContain("A bank account");
    expect(html).toContain("Type the UPI id again");
    expect(html.toLowerCase()).toContain('autocomplete="off"');
    expect(html).not.toContain("IFSC code"); // only for a bank account
  });
  it("shows a saved destination only by its last four characters", () => {
    const html = render("en", {
      ...base,
      state: "saved",
      kind: "bank",
      last4: "9012",
      ifsc: "SBIN0001234",
      holderName: "Ravi Kumar",
      changesLeft: 3,
    });
    expect(html).toContain("Refund to bank account ••••9012");
    expect(html).toContain("Account holder: Ravi Kumar");
    expect(html).toContain("You can change this 3 more times.");
    expect(html).not.toContain("<form");
  });
  it("does not offer a change when the database says it is locked", () => {
    const html = render("en", {
      ...base,
      state: "saved",
      kind: "upi",
      last4: "hdfc",
      canSet: false,
      changesLeft: 0,
    });
    expect(html).toContain("Refund to UPI id ••••hdfc");
    expect(html).toContain("This can no longer be changed.");
    expect(html).not.toContain("Change refund details");
  });
  it("says we are preparing the refund, with the amount, while staff work on it", () => {
    const html = render("en", {
      ...base,
      state: "saved",
      kind: "upi",
      last4: "hdfc",
      refund: { stage: "with_us", amountPaise: 40000, method: null, transferDate: null, utr: null },
    });
    expect(html).toContain("We are preparing your refund of");
    expect(html).toContain("400");
    expect(html).toContain("Refund to UPI id ••••hdfc");
  });
  it("tells the customer when we could not send it, and still lets them change the details", () => {
    const html = render("en", {
      ...base,
      state: "saved",
      kind: "upi",
      last4: "hdfc",
      refund: {
        stage: "could_not_pay",
        amountPaise: 40000,
        method: null,
        transferDate: null,
        utr: null,
      },
    });
    expect(html).toContain("We could not send your refund");
    expect(html).toContain("Change refund details");
  });
  it("shows what was sent: amount, how, when, to where and the reference; no form", () => {
    const html = render("en", {
      ...base,
      state: "closed",
      canSet: false,
      kind: "upi",
      last4: "hdfc",
      refund: {
        stage: "sent",
        amountPaise: 40000,
        method: "upi",
        transferDate: "2026-12-29",
        utr: "UTR123456",
      },
    });
    expect(html).toContain("We sent your refund of");
    expect(html).toContain("UPI");
    expect(html).toContain("29 Dec 2026");
    expect(html).toContain("to ••••hdfc");
    expect(html).toContain("Payment reference: UTR123456");
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Change refund details");
  });
  it("speaks Hindi", () => {
    const html = render("hi", { ...base, state: "needed" });
    expect(html).toContain("रिफ़ंड कहाँ भेजें");
    expect(html).toContain("UPI आईडी दोबारा लिखें");
  });
});
