import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getMessages } from "@korza/i18n";
import { createTranslator } from "next-intl";

vi.mock("./actions", () => ({ requestReturn: vi.fn(), cancelReturn: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

import { ReturnSection } from "./return-section";
import type { ReturnEligibility } from "./types";

const tFor = (locale: "en" | "hi") =>
  createTranslator({ locale, messages: getMessages(locale, ["returns"]), namespace: "returns" });

function render(locale: "en" | "hi", eligibility: ReturnEligibility): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: getMessages(locale, ["returns"]),
      children: createElement(ReturnSection, { locale, eligibility, t: tFor(locale) }),
    }),
  );
}

const line = (over = {}) => ({
  orderItemId: "a0000000-0000-4000-8000-000000000001",
  title: "Clay pot",
  qtyDelivered: 2,
  qtyAvailable: 2,
  windowEndsAt: "2026-12-20T10:00:00Z",
  blockedChangeOfMind: null,
  blockedFault: null,
  ...over,
});
const on = (lines: ReturnType<typeof line>[]): ReturnEligibility => ({
  enabled: true,
  photosRequired: "faults",
  reasons: [{ code: "damaged", kind: "fault", en: "Damaged", hi: "टूटा हुआ" }],
  shipments: [
    { shipmentId: "s1", sellerName: "Asha Crafts", deliveredAt: "2026-12-10T10:00:00Z", lines },
  ],
});

describe("ReturnSection", () => {
  it("renders nothing at all when returns are off", () => {
    expect(render("en", { enabled: false })).toBe("");
  });
  it("renders nothing when there is no delivered shipment", () => {
    expect(
      render("en", { enabled: true, photosRequired: "faults", reasons: [], shipments: [] }),
    ).toBe("");
  });
  it("shows a request button for a returnable line", () => {
    const html = render("en", on([line()]));
    expect(html).toContain("Return or exchange");
    expect(html).toContain("Clay pot");
    expect(html).toContain("You can return up to 2 of 2.");
    expect(html).toContain("aria-expanded");
  });
  it("says in words why a line cannot be returned, and offers no form when none can", () => {
    const closed = render(
      "en",
      on([line({ blockedChangeOfMind: "window_closed", blockedFault: "window_closed" })]),
    );
    expect(closed).toContain("The time to return this item has ended.");
    expect(closed).not.toContain("aria-expanded");
    const taken = render("en", on([line({ qtyAvailable: 0 })]));
    expect(taken).toContain("already asked to return all");
    const custom = render("en", on([line({ blockedChangeOfMind: "non_returnable" })]));
    expect(custom).toContain("cannot be returned for a change of mind");
    expect(custom).toContain("aria-expanded");
  });
  it("reads in Hindi", () => {
    const html = render("hi", on([line()]));
    expect(html).toContain("रिटर्न या एक्सचेंज");
    expect(html).toContain("aria-expanded");
  });
});
