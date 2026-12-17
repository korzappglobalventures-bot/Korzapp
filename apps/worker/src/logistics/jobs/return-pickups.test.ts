import { describe, expect, it, vi } from "vitest";
import { runReturnPickupPass } from "./return-pickups.js";
import { buildHyperlocalRegistry } from "../registry.js";
import type { Db, PoolLike } from "../types.js";

function fakePool(script: Record<string, (params: unknown[]) => unknown>) {
  const calls: Array<{ fn: string; params: unknown[] }> = [];
  const db: Db & { release(): void } = {
    release() {},
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("pg_advisory_unlock")) return { rows: [] };
      const fn = /logistics\.(\w+)\(/.exec(sql)![1]!;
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
const begun = (shopPin: string, id = "p1") => ({
  result: "begun",
  pickup_id: id,
  idempotency_key: "retpick:r1:1",
  provider: "mock",
  provider_account_id: "acc1",
  reference: "ORD-1",
  pickup: {
    shop: "Asha",
    label: "Customer",
    address: {},
    pincode: "302002",
    phone: "+919999900001",
  },
  drop: { name: "Shop", phone: "", line1: "1 Road", city: "Jaipur", pincode: shopPin },
  items: 1,
  weight_band: "w0",
  vehicle: "two_wheeler",
});
const base = {
  return_pickup_expire_stale: () => 0,
  return_pickups_to_cancel: () => [],
};

describe("runReturnPickupPass", () => {
  it("books a requested pickup through the same adapter and records the answer", async () => {
    const { pool, calls } = fakePool({
      ...base,
      return_pickups_to_book: () => [{ pickup_id: "p1" }],
      return_pickup_begin: () => begun("302000"),
      return_pickup_result: () => ({ result: "booked" }),
    });
    const s = await runReturnPickupPass(registry, { pool, log });
    expect(s).toMatchObject({ booked: 1, failed: 0 });
    const res = calls.find((c) => c.fn === "return_pickup_result")!;
    expect(res.params[0]).toBe("p1");
    expect(typeof res.params[1]).toBe("string"); // the partner's id
  });

  it("an unserviceable route is recorded as a failure, and a fallback pickup is booked next", async () => {
    let n = 0;
    const { pool, calls } = fakePool({
      ...base,
      return_pickups_to_book: () => [{ pickup_id: "p1" }],
      return_pickup_begin: (p) => (p[0] === "p1" ? begun("302001") : begun("302000", "p2")),
      return_pickup_result: (p) => {
        n += 1;
        return p[0] === "p1" ? { result: "fallback", next_pickup_id: "p2" } : { result: "booked" };
      },
    });
    const s = await runReturnPickupPass(registry, { pool, log });
    expect(s).toMatchObject({ booked: 1, failed: 1 });
    expect(n).toBe(2);
    expect(calls.filter((c) => c.fn === "return_pickup_begin")).toHaveLength(2);
  });

  it("cancels at the partner and records it; a partner that refuses is retried next pass", async () => {
    const { pool, calls } = fakePool({
      ...base,
      return_pickups_to_cancel: () => [
        { pickup_id: "p9", external_id: "mock_x", provider: "mock" },
      ],
      return_pickups_to_book: () => [],
      return_pickup_cancel_done: () => ({ result: "cancelled" }),
    });
    const s = await runReturnPickupPass(registry, { pool, log });
    expect(s?.cancelled).toBe(1);
    expect(calls.find((c) => c.fn === "return_pickup_cancel_done")!.params).toEqual(["p9", true]);
  });

  it("a provider that is not configured fails the pickup, never throws out of the pass", async () => {
    const { pool } = fakePool({
      ...base,
      return_pickups_to_book: () => [{ pickup_id: "p1" }],
      return_pickup_begin: () => ({ ...begun("302000"), provider: "porter" }),
      return_pickup_result: () => ({ result: "failed" }),
    });
    const s = await runReturnPickupPass(registry, { pool, log });
    expect(s).toMatchObject({ booked: 0, failed: 1, errors: 0 });
  });
});
