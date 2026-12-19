import { getMessages } from "@korza/i18n";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CourierTrackingView } from "./courier-tracking-view";

vi.mock("server-only", () => ({}));
vi.mock("./courier-actions", () => ({ replyCourierQuestion: vi.fn() }));
vi.mock("next-intl", async (orig) => ({
  ...(await orig<typeof import("next-intl")>()),
  useTranslations: () => (k: string) => k,
}));
const { parseCourierTracking } = await import("./courier-tracking");
const mk = (locale: "en" | "hi") =>
  createTranslator({ locale, messages: getMessages(locale, ["orders"]), namespace: "orders" });

const raw = {
  shipment_id: "s1",
  delivery_mode: "COURIER",
  status: "delivery_failed",
  awb: {
    code: "KZ1234ABCD",
    courier_name: "Mock Express",
    status: "delivery_attempt_failed",
    pickup_scheduled_at: null,
    tracking_url: "https://example.test/t/1",
    delivery_attempts: 1,
  },
  ndr: {
    case_id: "c1",
    attempt_no: 1,
    reason: "customer_unavailable",
    status: "open",
    reply_by: "2026-12-21T10:00:00Z",
    can_reply: true,
  },
  events: [
    { status: "booked", at: "2026-12-19T05:00:00Z", note: null },
    { status: "delivery_attempt_failed", at: "2026-12-19T09:00:00Z", note: "customer_unavailable" },
  ],
};

describe("courier tracking", () => {
  it("reads a fixed key set and drops anything but an https link", () => {
    const p = parseCourierTracking({ ...raw, awb: { ...raw.awb, tracking_url: "http://x" } });
    expect(p.awb?.trackingUrl).toBeNull();
    expect(parseCourierTracking(raw).awb?.trackingUrl).toBe("https://example.test/t/1");
    expect(parseCourierTracking(raw).question?.canReply).toBe(true);
  });
  it("renders the waybill and the failed-delivery question in English and Hindi", () => {
    const tracking = parseCourierTracking(raw);
    for (const l of ["en", "hi"] as const) {
      const html = renderToStaticMarkup(
        <CourierTrackingView
          items={[{ sellerName: "Shop", tracking }]}
          orderId="o1"
          t={mk(l) as never}
          locale={l}
        />,
      );
      expect(html).toContain("KZ1234ABCD");
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('value="reattempt"');
      expect(html).toContain('value="return"');
    }
  });
  it("shows no question once it is answered", () => {
    const tracking = parseCourierTracking({
      ...raw,
      ndr: { ...raw.ndr, status: "reattempt", can_reply: false },
    });
    const html = renderToStaticMarkup(
      <CourierTrackingView
        items={[{ sellerName: "Shop", tracking }]}
        orderId="o1"
        t={mk("en") as never}
        locale="en"
      />,
    );
    expect(html).not.toContain('value="reattempt"');
  });
  it("renders nothing without courier shipments", () => {
    expect(
      renderToStaticMarkup(
        <CourierTrackingView items={[]} orderId="o1" t={mk("en") as never} locale="en" />,
      ),
    ).toBe("");
  });
});
