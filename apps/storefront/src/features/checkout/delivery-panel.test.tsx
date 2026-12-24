import { getMessages } from "@korza/i18n";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DeliveryOffer, DeliveryView } from "./delivery";
import { DeliveryPanel, type DeliveryPanelProps } from "./delivery-panel";

const NOW = new Date("2026-12-14T06:00:00Z"); // 11:30 IST

function offer(over: Partial<DeliveryOffer> = {}): DeliveryOffer {
  return {
    sellerId: "s1",
    sellerName: "Shop One",
    offered: ["SELF", "PICKUP"],
    recommended: "SELF",
    reason: null,
    selfReason: null,
    zonesNotSet: false,
    slots: [
      { index: 1, label: "Morning", from: "10:00", to: "12:00" },
      { index: 2, label: "Evening", from: "17:30", to: "19:30" },
    ],
    cutoffTime: "17:00",
    earliestDay: "2026-12-14",
    lastDay: "2026-12-15",
    subtotalPaise: 10000,
    fees: {},
    ...over,
  };
}
const view = (...sellers: DeliveryOffer[]): DeliveryView => ({
  addressId: "a1",
  pincode: "302001",
  ok: true,
  sellers,
});

function render(over: Partial<DeliveryPanelProps>, locale: "en" | "hi" = "en") {
  const props: DeliveryPanelProps = {
    locale,
    shops: [{ sellerId: "s1", ordinal: 1, itemCount: 2, feeText: "Delivery fee: ₹0.00" }],
    delivery: view(offer()),
    checking: false,
    failed: false,
    choices: {},
    onChoose: () => {},
    onRetry: () => {},
    now: NOW,
    ...over,
  };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale, ["checkout"])}>
      <DeliveryPanel {...props} />
    </NextIntlClientProvider>,
  );
}

describe("DeliveryPanel", () => {
  it("selects the recommended option and marks it", () => {
    const out = render({});
    expect(out).toContain("Shop One");
    expect(out).toMatch(/id="delivery-s1-SELF"[^>]*checked/);
    expect(out).not.toMatch(/id="delivery-s1-PICKUP"[^>]*checked/);
    expect(out).toContain("Recommended");
    expect(out).toContain("Delivery fee: ₹0.00");
  });
  it("selects the customer's pick when they switched", () => {
    const out = render({ choices: { s1: { mode: "PICKUP" } } });
    expect(out).toMatch(/id="delivery-s1-PICKUP"[^>]*checked/);
    expect(out).not.toContain('id="slot-s1"'); // no slot for pickup
  });
  it("offers slots by day, only the ones that have not started, and says what the cut-off does", () => {
    const out = render({});
    expect(out).toContain('id="slot-s1"');
    expect(out).toContain("No preferred slot");
    expect(out).toContain('value="2026-12-14|2"'); // today's evening slot is still ahead
    expect(out).not.toContain('value="2026-12-14|1"');
    expect(out).toContain('value="2026-12-15|1"');
    expect(out).toContain("from the next day");
    expect(out).toContain("17:00");
  });
  it("selects the chosen slot", () => {
    const out = render({
      choices: { s1: { mode: "SELF", slot: { day: "2026-12-15", index: 1 } } },
    });
    expect(out).toMatch(/value="2026-12-15\|1"[^>]*selected/);
  });
  it("names a shop that cannot deliver, with the reason in words and what to do", () => {
    const out = render({
      delivery: view(offer({ offered: [], recommended: null, reason: "outside_zone", slots: [] })),
    });
    expect(out).toContain("Shop One cannot deliver to this address");
    expect(out).toContain("does not deliver to PIN code 302001");
    expect(out).toContain("Choose another delivery address");
    expect(out).toContain('role="alert"');
    expect(out).not.toContain('type="radio"');
  });
  it("shows the shop's own pickup hours next to the pickup choice (migration 0234)", () => {
    const out = render({
      delivery: view(
        offer({
          offered: ["PICKUP"],
          recommended: "PICKUP",
          pickupHours: { mon: "9 am to 6 pm", sun: "Closed" },
        }),
      ),
    });
    expect(out).toContain("Pickup hours:");
    expect(out).toContain("Mon: 9 am to 6 pm");
    expect(out).toContain("Sun: Closed");
  });
  it("says a shop on holiday is not taking orders (migration 0233)", () => {
    const out = render({
      delivery: view(offer({ offered: [], recommended: null, reason: "holiday", slots: [] })),
    });
    expect(out).toContain("on holiday and is not taking new orders");
  });
  it("says why home delivery is missing when only pickup is offered", () => {
    const out = render({
      delivery: view(
        offer({
          offered: ["PICKUP"],
          recommended: "PICKUP",
          selfReason: "outside_zone",
          slots: [],
        }),
      ),
    });
    expect(out).toContain("Home delivery from this shop does not reach PIN code 302001");
    expect(out).toMatch(/id="delivery-s1-PICKUP"[^>]*checked/);
  });
  it("shows the checking line while the answer is on its way, and keeps the shop and its fee", () => {
    const out = render({ delivery: null, checking: true });
    expect(out).toContain('role="status"');
    expect(out).toContain("Checking delivery options");
    expect(out).toContain("Shop 1");
    expect(out).toContain("Delivery fee: ₹0.00");
    expect(out).not.toContain('type="radio"');
  });
  it("offers a retry when the check failed", () => {
    const out = render({ delivery: null, failed: true });
    expect(out).toContain("could not check delivery");
    expect(out).toContain("Try again");
  });
  it("renders in Hindi", () => {
    const out = render({}, "hi");
    expect(out).toContain("सुझाया गया");
    expect(out).toContain("कोई खास समय नहीं");
  });

  it("shows the rider option with its time, and a checking line while the quote is pending", () => {
    const rider = offer({
      offered: ["HYPERLOCAL"],
      recommended: "HYPERLOCAL",
      hyperlocal: { state: "offered", etaMinutes: 35 },
    });
    const out = render({ delivery: view(rider) });
    expect(out).toContain("Rider delivery");
    expect(out).toContain("about 35 min");
    const pending = offer({
      offered: [],
      recommended: null,
      reason: "hyperlocal_quote_pending",
      hyperlocal: { state: "quote_pending", etaMinutes: null },
    });
    const wait = render({ delivery: view(pending) });
    expect(wait).toContain("Checking rider delivery");
    expect(wait).not.toContain("cannot deliver to this address");
    expect(render({ delivery: view(pending) }, "hi")).toContain("राइडर डिलीवरी");
  });
});
