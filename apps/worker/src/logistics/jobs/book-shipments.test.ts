import { describe, expect, it, vi } from "vitest";
import { runBookingPass } from "./book-shipments.js";
import { buildHyperlocalRegistry } from "../registry.js";
import type { Db, PoolLike } from "../types.js";

// A scripted database: each logistics.* function answers from a table; every call is recorded.
function fakePool(script: Record<string, (params: unknown[]) => unknown>) {
  const calls: Array<{ fn: string; params: unknown[] }> = [];
  const db: Db & { release(): void } = {
    release() {},
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("pg_advisory_unlock")) return { rows: [] };
      const m = /logistics\.(\w+)\(/.exec(sql);
      const fn = m![1]!;
      calls.push({ fn, params });
      const h = script[fn];
      if (!h) throw new Error(`unscripted ${fn}`);
      return { rows: [{ r: h(params) }] };
    },
  };
  const pool: PoolLike = { connect: async () => db };
  return { pool, calls };
}
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const registry = buildHyperlocalRegistry({
  NODE_ENV: "test",
  MOCK_HYPERLOCAL_WEBHOOK_SECRET: undefined,
});
const begun = (pin: string, id = "b1") => ({
  result: "begun",
  booking_id: id,
  idempotency_key: `book:s1:1`,
  provider: "mock",
  provider_account_id: "acc1",
  reference: "ORD-1",
  pickup: { shop: "S", label: "L", address: {}, pincode: "302001" },
  drop: { name: "Asha", phone: "+919999900001", line1: "1 Road", city: "Jaipur", pincode: pin },
  items: 1,
  weight_band: "w0",
  vehicle: "two_wheeler",
});
const none = {
  shipments_to_book: () => [],
  bookings_to_cancel: () => [],
  requested_bookings_stale: () => [],
};

describe("booking job", () => {
  it("books: quote cached nowhere, so it asks the partner and stores the answer, then records the booking", async () => {
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => begun("302000"),
      fresh_quote: () => null,
      quote_store: () => "q1",
      booking_result: () => ({ result: "booked" }),
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.booked).toBe(1);
    const res = calls.find((c) => c.fn === "booking_result")!;
    expect(res.params[1]).toBe("q1"); // the quote id is passed on
    expect(String(res.params[2])).toMatch(/^mock_/); // the partner's id
    expect(calls.some((c) => c.fn === "quote_store")).toBe(true);
  });
  it("uses a fresh cached quote and does not ask the partner again", async () => {
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => begun("302000"),
      fresh_quote: () => ({ quote_id: "q9", serviceable: true, fare_paise: 3300 }),
      booking_result: () => ({ result: "booked" }),
    });
    await runBookingPass(registry, { pool, log });
    expect(calls.some((c) => c.fn === "quote_store")).toBe(false);
    expect(calls.find((c) => c.fn === "booking_result")!.params[1]).toBe("q9");
  });
  it("an unserviceable quote is a failed attempt, and the job follows the database's fallback to the next provider", async () => {
    let n = 0;
    let results = 0;
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => (++n === 1 ? begun("302001", "b1") : begun("302000", "b2")),
      fresh_quote: () => null,
      quote_store: () => "q1",
      booking_result: () => (++results === 1 ? { result: "fallback" } : { result: "booked" }),
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.failed).toBe(1);
    expect(sum?.booked).toBe(1);
    expect(calls.filter((c) => c.fn === "booking_begin")).toHaveLength(2);
  });
  it("a timeout from the partner is recorded as failure 'timeout'", async () => {
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => begun("302007"),
      fresh_quote: () => null,
      quote_store: () => "q1",
      booking_result: () => ({ result: "unavailable" }),
    });
    await runBookingPass(registry, { pool, log });
    expect(calls.find((c) => c.fn === "booking_result")!.params[3]).toBe("timeout");
  });
  it("a price above the cap is cancelled at the partner, using the id the database names", async () => {
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => begun("302004"),
      fresh_quote: () => ({ quote_id: "q9", serviceable: true, fare_paise: 3500 }),
      booking_result: () => ({ result: "unavailable", cancel_external_id: "mock_x" }),
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.failed).toBe(1);
    expect(calls.filter((c) => c.fn === "booking_result")).toHaveLength(1);
  });
  it("a stub provider (not configured) fails the attempt instead of crashing the pass", async () => {
    const { pool, calls } = fakePool({
      ...none,
      shipments_to_book: () => [{ shipment_id: "s1", rebook: false }],
      booking_begin: () => ({ ...begun("302000"), provider: "porter" }),
      fresh_quote: () => null,
      booking_result: () => ({ result: "unavailable" }),
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.errors).toBe(0);
    expect(calls.find((c) => c.fn === "booking_result")!.params[3]).toBe("provider_error");
  });
  it("cancels at the partner, records it, and rebooks when asked", async () => {
    let began = false;
    const { pool, calls } = fakePool({
      ...none,
      bookings_to_cancel: () => [
        {
          booking_id: "b1",
          external_id: "mock_x",
          provider: "mock",
          shipment_id: "s1",
          rebook: true,
        },
      ],
      booking_cancel_done: () => ({ result: "cancelled" }),
      booking_begin: () => {
        began = true;
        return { result: "unavailable" };
      },
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.cancelled).toBe(1);
    expect(began).toBe(true);
    expect(calls.find((c) => c.fn === "booking_begin")!.params[1]).toBe(true); // rebook flag passed
  });
  it("recovers a stuck 'requested' booking from the partner's own record", async () => {
    const { pool, calls } = fakePool({
      ...none,
      requested_bookings_stale: () => [
        { booking_id: "b1", idempotency_key: "book:s1:1", provider: "mock" },
      ],
      booking_result: () => ({ result: "booked" }),
    });
    const sum = await runBookingPass(registry, { pool, log });
    expect(sum?.recovered).toBe(1);
    expect(calls.find((c) => c.fn === "booking_result")!.params[1]).toMatch(/^mock_/);
  });
  it("does nothing when another worker holds the lock", async () => {
    const pool: PoolLike = {
      connect: async () => ({ release() {}, query: async () => ({ rows: [{ ok: false }] }) }),
    };
    expect(await runBookingPass(registry, { pool, log })).toBeNull();
  });
});
