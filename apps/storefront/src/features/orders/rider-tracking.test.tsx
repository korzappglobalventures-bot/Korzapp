import { getMessages } from "@korza/i18n";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RiderTrackingView } from "./rider-tracking-view";

vi.mock("server-only", () => ({}));
const { parseRiderTracking } = await import("./rider-tracking");
const mk = (locale: "en" | "hi") =>
  createTranslator({ locale, messages: getMessages(locale, ["orders"]), namespace: "orders" });

const raw = {
  shipment_id: "s1",
  delivery_mode: "HYPERLOCAL",
  status: "partner_assigned",
  tracking: { status: "assigned", tracking_url: "https://example.test/t/1", rider_label: "Ravi" },
  events: [
    { status: "booked", at: "2026-12-17T05:00:00Z", note: null },
    { status: "assigned", at: "2026-12-17T05:05:00Z", note: null },
  ],
};

describe("rider tracking", () => {
  it("reads the fixed key set and drops anything but an https link", () => {
    const p = parseRiderTracking({
      ...raw,
      tracking: { ...raw.tracking, tracking_url: "http://x" },
    });
    expect(p.tracking?.trackingUrl).toBeNull();
    expect(parseRiderTracking(raw).tracking?.trackingUrl).toBe("https://example.test/t/1");
  });
  it("renders status, rider and link in English and Hindi", () => {
    const tracking = parseRiderTracking(raw);
    const en = renderToStaticMarkup(
      <RiderTrackingView
        items={[{ sellerName: "Shop", tracking }]}
        t={mk("en") as never}
        locale="en"
      />,
    );
    expect(en).toContain("Rider delivery");
    expect(en).toContain("Ravi");
    expect(en).toContain('rel="noopener noreferrer"');
    const hi = renderToStaticMarkup(
      <RiderTrackingView
        items={[{ sellerName: "Shop", tracking }]}
        t={mk("hi") as never}
        locale="hi"
      />,
    );
    expect(hi).toContain("राइडर");
  });
  it("renders nothing without items", () => {
    expect(
      renderToStaticMarkup(<RiderTrackingView items={[]} t={mk("en") as never} locale="en" />),
    ).toBe("");
  });
});
