import { describe, expect, it } from "vitest";
import {
  MockHyperlocalProvider,
  mockExternalId,
  scenarioFor,
  signMockBody,
} from "./mock-provider.js";
import { ProviderTimeout, WebhookParseError } from "./provider.js";

const SECRET = "dev-only-test-secret-0001";
const p = new MockHyperlocalProvider(SECRET, 10);
const T0 = new Date("2026-01-01T00:00:00.000Z");
const at = (steps: number) => new Date(T0.getTime() + steps * 10_000);
const ctx = (pin: string) => ({ externalId: "mock_ext", bookedAt: T0, dropPincode: pin });
const statuses = async (pin: string, steps: number) =>
  (await p.track(ctx(pin), at(steps))).map((e) => e.status);
const book = (pin: string, quoted?: number) =>
  p.book({
    idempotencyKey: "book:s1:1",
    reference: "ORD-1",
    pickup: { shop: "S", label: "L", address: {}, pincode: "302001" },
    drop: { name: "Asha", phone: "+919999900001", line1: "1 Road", city: "Jaipur", pincode: pin },
    items: 1,
    weightBand: "w0",
    vehicle: "two_wheeler",
    ...(quoted !== undefined ? { quotedFarePaise: quoted } : {}),
  });

describe("mock hyperlocal provider: scenarios by the last digit of the drop pincode", () => {
  it("maps digits to scenarios", () => {
    expect(
      [
        "302000",
        "302001",
        "302002",
        "302003",
        "302004",
        "302005",
        "302006",
        "302007",
        "302008",
        "302009",
      ].map(scenarioFor),
    ).toEqual([
      "normal",
      "unserviceable",
      "no_rider",
      "partner_cancels",
      "price_changed",
      "delayed",
      "delivery_failed",
      "timeout",
      "normal",
      "reassigned",
    ]);
  });
  it("quotes a price and an ETA, or says unserviceable", async () => {
    const q = await p.quote({
      pickupPincode: "302001",
      dropPincode: "302000",
      vehicle: "two_wheeler",
      weightBand: "w0",
    });
    expect(q.serviceable).toBe(true);
    expect(q.farePaise).toBeGreaterThanOrEqual(3000);
    expect(q.etaMinutes).toBeGreaterThan(0);
    expect(
      await p.quote({
        pickupPincode: "302001",
        dropPincode: "302001",
        vehicle: "two_wheeler",
        weightBand: "w0",
      }),
    ).toEqual({ serviceable: false });
  });
  it("books with a key-derived id, so a retry names the same booking", async () => {
    const a = await book("302000", 3500);
    const b = await book("302000", 3500);
    expect(a).toEqual(b);
    expect(a.ok && a.externalId).toBe(mockExternalId("book:s1:1"));
  });
  it("refuses with no rider, raises a timeout, and books 500 paise above the quote when the price changes", async () => {
    expect(await book("302002")).toEqual({ ok: false, failureCode: "no_rider" });
    await expect(book("302007")).rejects.toBeInstanceOf(ProviderTimeout);
    const r = await book("302004", 3500);
    expect(r.ok && r.farePaise).toBe(4000);
  });
  it("walks the normal path one step at a time", async () => {
    expect(await statuses("302000", 0)).toEqual(["booked"]);
    expect(await statuses("302000", 2)).toEqual(["booked", "assigned", "picked_up"]);
    expect(await statuses("302000", 9)).toEqual([
      "booked",
      "assigned",
      "picked_up",
      "out_for_delivery",
      "delivered",
    ]);
  });
  it("the partner cancels, the delivery fails, the rider is reassigned, a delay is a note", async () => {
    expect(await statuses("302003", 9)).toEqual(["booked", "assigned", "cancelled"]);
    expect(await statuses("302006", 9)).toEqual([
      "booked",
      "assigned",
      "picked_up",
      "out_for_delivery",
      "failed",
    ]);
    const re = await p.track(ctx("302009"), at(9));
    expect(re.map((e) => e.status)).toEqual([
      "booked",
      "assigned",
      "booked",
      "assigned",
      "picked_up",
      "out_for_delivery",
      "delivered",
    ]);
    expect(re[2]?.extra.back_edge).toBe(true);
    expect(new Set(re.map((e) => e.eventKey)).size).toBe(re.length); // every event has its own key
    expect(await statuses("302005", 9)).toContain("delayed");
  });
  it("is pure: the same inputs give the same events, so re-sending is harmless", async () => {
    expect(await p.track(ctx("302000"), at(3))).toEqual(await p.track(ctx("302000"), at(3)));
  });
});

describe("mock hyperlocal provider: the signed webhook path", () => {
  it("signs an event and verifies and parses it back to the same event", async () => {
    const [e] = await p.track(ctx("302000"), at(1));
    const { rawBody, headers } = p.signEvent(e!);
    expect(p.verifyWebhook(rawBody, headers)).toBe(true);
    const [back] = p.parseWebhook(rawBody);
    expect(back).toMatchObject({ eventKey: e!.eventKey, externalId: "mock_ext", status: "booked" });
    expect(back!.redacted).not.toHaveProperty("rider_label");
  });
  it("refuses a missing, malformed, wrong-secret or tampered signature", async () => {
    const [e] = await p.track(ctx("302000"), at(1));
    const { rawBody, headers } = p.signEvent(e!);
    expect(p.verifyWebhook(rawBody, {})).toBe(false);
    expect(p.verifyWebhook(rawBody, { "x-mock-signature": "zz" })).toBe(false);
    expect(
      p.verifyWebhook(rawBody, {
        "x-mock-signature": signMockBody("another-secret-000001", rawBody),
      }),
    ).toBe(false);
    expect(p.verifyWebhook(rawBody + " ", headers)).toBe(false);
  });
  it("rejects an unreadable body", () => {
    expect(() => p.parseWebhook("not json")).toThrow(WebhookParseError);
    expect(() => p.parseWebhook('{"id":"x"}')).toThrow(WebhookParseError);
    expect(() =>
      p.parseWebhook(
        '{"id":"x","external_id":"e","status":"flying","occurred_at":"2026-01-01T00:00:00.000Z"}',
      ),
    ).toThrow(WebhookParseError);
  });
});
