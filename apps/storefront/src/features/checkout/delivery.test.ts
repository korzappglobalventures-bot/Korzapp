import { describe, expect, it } from "vitest";
import {
  blockedOffers,
  bookableSlots,
  deliveryPayload,
  effectiveMode,
  reconcileChoices,
  riderChosen,
  riderQuotePending,
  shopFee,
  slotDays,
  totalFee,
  type DeliveryOffer,
  type DeliveryView,
} from "./delivery";

const slots = [
  { index: 1, label: "Morning", from: "10:00", to: "12:00" },
  { index: 2, label: "Evening", from: "17:30", to: "19:30" },
];

function offer(over: Partial<DeliveryOffer> = {}): DeliveryOffer {
  return {
    sellerId: "s1",
    sellerName: "Shop One",
    offered: ["SELF", "PICKUP"],
    recommended: "SELF",
    reason: null,
    selfReason: null,
    zonesNotSet: false,
    slots,
    cutoffTime: "17:00",
    earliestDay: "2026-12-14",
    lastDay: "2026-12-17",
    subtotalPaise: 10000,
    fees: {},
    ...over,
  };
}
const view = (...sellers: DeliveryOffer[]): DeliveryView => ({
  addressId: "a1",
  pincode: "302001",
  ok: sellers.every((s) => s.recommended !== null),
  sellers,
});

// 2026-12-14 06:00 UTC = 11:30 IST
const NOW = new Date("2026-12-14T06:00:00Z");

describe("effectiveMode", () => {
  it("uses the recommended mode when nothing was chosen", () => {
    expect(effectiveMode(offer(), undefined)).toBe("SELF");
    expect(effectiveMode(offer({ offered: ["PICKUP"], recommended: "PICKUP" }), {})).toBe("PICKUP");
  });
  it("uses the choice when it is offered", () => {
    expect(effectiveMode(offer(), { mode: "PICKUP" })).toBe("PICKUP");
  });
  it("falls back to the recommended mode when the choice is not offered", () => {
    expect(
      effectiveMode(offer({ offered: ["PICKUP"], recommended: "PICKUP" }), { mode: "SELF" }),
    ).toBe("PICKUP");
  });
  it("is null when the shop cannot deliver", () => {
    expect(effectiveMode(offer({ offered: [], recommended: null }), undefined)).toBeNull();
  });
});

describe("slotDays and bookableSlots", () => {
  it("lists the days from the earliest to the last", () => {
    expect(slotDays(offer())).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]);
  });
  it("is empty without home delivery", () => {
    expect(slotDays(offer({ earliestDay: null, lastDay: null }))).toEqual([]);
  });
  it("crosses a month end", () => {
    expect(slotDays(offer({ earliestDay: "2026-12-30", lastDay: "2027-01-02" }))).toEqual([
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });
  it("hides a slot that already started today (IST) and keeps later ones", () => {
    expect(bookableSlots(offer(), "2026-12-14", NOW).map((s) => s.index)).toEqual([2]);
    expect(bookableSlots(offer(), "2026-12-15", NOW).map((s) => s.index)).toEqual([1, 2]);
  });
  it("treats a slot that starts exactly now as started", () => {
    const at = new Date("2026-12-14T04:30:00Z"); // 10:00 IST
    expect(bookableSlots(offer(), "2026-12-14", at).map((s) => s.index)).toEqual([2]);
  });
});

describe("reconcileChoices (the address changed)", () => {
  const picked = { s1: { mode: "SELF" as const, slot: { day: "2026-12-15", index: 1 } } };
  it("keeps a choice that is still valid, and returns the same object", () => {
    expect(reconcileChoices(picked, view(offer()), NOW)).toBe(picked);
  });
  it("drops a mode that is no longer offered, and the slot with it", () => {
    const v = view(
      offer({
        offered: ["PICKUP"],
        recommended: "PICKUP",
        slots: [],
        earliestDay: null,
        lastDay: null,
      }),
    );
    expect(reconcileChoices(picked, v, NOW)).toEqual({});
  });
  it("drops a slot that is outside the new window but keeps the mode", () => {
    const v = view(offer({ earliestDay: "2026-12-16", lastDay: "2026-12-19" }));
    expect(reconcileChoices(picked, v, NOW)).toEqual({ s1: { mode: "SELF" } });
  });
  it("drops a slot that no longer exists", () => {
    const v = view(offer({ slots: [slots[1]!] }));
    expect(reconcileChoices(picked, v, NOW)).toEqual({ s1: { mode: "SELF" } });
  });
  it("drops the choice of a shop that is not in the answer", () => {
    expect(reconcileChoices(picked, view(offer({ sellerId: "other" })), NOW)).toEqual({});
  });
  it("drops everything while there is no answer", () => {
    expect(reconcileChoices(picked, null, NOW)).toEqual({});
  });
  it("drops a slot when the mode switched to pickup", () => {
    const c = { s1: { mode: "PICKUP" as const, slot: { day: "2026-12-15", index: 1 } } };
    expect(reconcileChoices(c, view(offer()), NOW)).toEqual({ s1: { mode: "PICKUP" } });
  });
});

describe("deliveryPayload", () => {
  it("is null when the customer chose nothing", () => {
    expect(deliveryPayload({}, view(offer()))).toBeNull();
    expect(deliveryPayload({ s1: {} }, view(offer()))).toBeNull();
  });
  it("is null without an answer", () => {
    expect(deliveryPayload({ s1: { mode: "SELF" } }, null)).toBeNull();
  });
  it("sends the chosen mode and slot", () => {
    expect(
      deliveryPayload(
        { s1: { mode: "SELF", slot: { day: "2026-12-15", index: 2 } } },
        view(offer()),
      ),
    ).toEqual({ s1: { mode: "SELF", slot: { day: "2026-12-15", index: 2 } } });
  });
  it("never sends a slot for pickup, a mode that is not offered, or a shop that is not in the cart", () => {
    const v = view(offer());
    expect(
      deliveryPayload({ s1: { mode: "PICKUP", slot: { day: "2026-12-15", index: 1 } } }, v),
    ).toEqual({
      s1: { mode: "PICKUP" },
    });
    expect(deliveryPayload({ gone: { mode: "SELF" } }, v)).toBeNull();
    const pickupOnly = view(offer({ offered: ["PICKUP"], recommended: "PICKUP" }));
    expect(deliveryPayload({ s1: { mode: "SELF" } }, pickupOnly)).toBeNull();
  });
});

describe("blockedOffers", () => {
  it("names the shops that cannot deliver", () => {
    const v = view(
      offer(),
      offer({ sellerId: "s2", offered: [], recommended: null, reason: "outside_zone" }),
    );
    expect(blockedOffers(v).map((o) => o.sellerId)).toEqual(["s2"]);
    expect(blockedOffers(null)).toEqual([]);
  });
});

describe("delivery fee (migration 0118)", () => {
  const fee = offer({ sellerId: "s1", fees: { SELF: 4000, PICKUP: 0 } });
  const other = offer({ sellerId: "s2", offered: ["SELF"], fees: { SELF: 7000 } });
  it("charges the fee of the mode that will be used", () => {
    expect(shopFee(fee, undefined)).toBe(4000);
    expect(shopFee(fee, { mode: "PICKUP" })).toBe(0);
  });
  it("is 0 when the answer carries no fee (older database) or nothing is offered", () => {
    expect(shopFee(offer(), undefined)).toBe(0);
    expect(shopFee(offer({ offered: [], recommended: null, fees: {} }), undefined)).toBe(0);
  });
  it("adds the shops up, and is 0 without an answer", () => {
    expect(totalFee(view(fee, other), {})).toBe(11000);
    expect(totalFee(view(fee, other), { s1: { mode: "PICKUP" } })).toBe(7000);
    expect(totalFee(null, {})).toBe(0);
  });
});

describe("rider delivery (migration 0173)", () => {
  const rider = offer({
    offered: ["HYPERLOCAL"],
    recommended: "HYPERLOCAL",
    fees: { HYPERLOCAL: 7101 },
    hyperlocal: { state: "offered", etaMinutes: 35 },
  });
  it("counts the rider fee and knows cash on delivery is off", () => {
    expect(totalFee(view(rider), {})).toBe(7101);
    expect(riderChosen(view(rider), {})).toBe(true);
    expect(riderChosen(view(offer()), {})).toBe(false);
  });
  it("only a choice of the rider mode turns cash off when the shop also offers pickup", () => {
    const both = offer({ offered: ["PICKUP", "HYPERLOCAL"], recommended: "PICKUP" });
    expect(riderChosen(view(both), {})).toBe(false);
    expect(riderChosen(view(both), { s1: { mode: "HYPERLOCAL" } })).toBe(true);
  });
  it("reports a pending quote so the page asks again", () => {
    const pending = offer({
      offered: [],
      recommended: null,
      reason: "hyperlocal_quote_pending",
      hyperlocal: { state: "quote_pending", etaMinutes: null },
    });
    expect(riderQuotePending(view(pending))).toBe(true);
    expect(riderQuotePending(view(rider))).toBe(false);
    expect(riderQuotePending(null)).toBe(false);
  });
});

describe("courier delivery (migration 0211)", () => {
  const courier = offer({
    offered: ["COURIER"],
    recommended: "COURIER",
    fees: { COURIER: 6000 },
    courier: { state: "offered", etaDays: 3 },
  });
  it("counts the courier fee and knows cash on delivery is off", () => {
    expect(totalFee(view(courier), {})).toBe(6000);
    expect(riderChosen(view(courier), {})).toBe(true);
  });
  it("only a choice of the courier mode turns cash off when the shop also offers pickup", () => {
    const both = offer({ offered: ["PICKUP", "COURIER"], recommended: "PICKUP" });
    expect(riderChosen(view(both), {})).toBe(false);
    expect(riderChosen(view(both), { s1: { mode: "COURIER" } })).toBe(true);
  });
});
