import { describe, expect, it, vi } from "vitest";
import { runQuotePass } from "./quote-requests.js";
import { buildHyperlocalRegistry } from "../registry.js";
import type { Db, PoolLike } from "../types.js";

function fakePool(reqs: object[], accounts: object[]) {
  const calls: Array<{ fn: string; params: unknown[] }> = [];
  const db: Db & { release(): void } = {
    release() {},
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("pg_try_advisory_lock")) return { rows: [{ ok: true }] };
      if (sql.includes("pg_advisory_unlock")) return { rows: [] };
      const fn = /logistics\.(\w+)\(/.exec(sql)![1]!;
      calls.push({ fn, params });
      if (fn === "quote_requests_claim") return { rows: [{ r: reqs }] };
      if (fn === "quote_accounts") return { rows: [{ r: accounts }] };
      return { rows: [{ r: null }] };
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
const req = (drop: string) => ({
  id: `r-${drop}`,
  pickup_pincode: "302001",
  drop_pincode: drop,
  vehicle: "two_wheeler",
  weight_band: "w0",
});

describe("runQuotePass", () => {
  it("stores a serviceable mock quote and marks the request done", async () => {
    const { pool, calls } = fakePool([req("302000")], [{ id: "acc1", provider: "mock" }]);
    const s = await runQuotePass(registry, { pool, log });
    expect(s).toEqual({ claimed: 1, stored: 1, failed: 0 });
    const st = calls.find((c) => c.fn === "quote_store")!;
    expect(st.params.slice(0, 3)).toEqual(["acc1", "302001", "302000"]);
    expect(st.params[5]).toBe(true);
    expect(typeof st.params[6]).toBe("number");
    expect(calls.find((c) => c.fn === "quote_request_done")!.params).toEqual(["r-302000", true]);
  });

  it("stores one unserviceable answer (drop pincode ending 1) with no fare", async () => {
    const { pool, calls } = fakePool([req("302001")], [{ id: "acc1", provider: "mock" }]);
    await runQuotePass(registry, { pool, log });
    const st = calls.find((c) => c.fn === "quote_store")!;
    expect(st.params[5]).toBe(false);
    expect(st.params[6]).toBeNull();
  });

  it("skips a provider that is not configured, and fails the request when nobody answered", async () => {
    const { pool, calls } = fakePool([req("302000")], [{ id: "acc9", provider: "porter" }]);
    const s = await runQuotePass(registry, { pool, log });
    expect(s).toEqual({ claimed: 1, stored: 0, failed: 1 });
    expect(calls.some((c) => c.fn === "quote_store")).toBe(false);
    expect(calls.find((c) => c.fn === "quote_request_done")!.params).toEqual(["r-302000", false]);
  });

  it("falls back to the second provider and does not store the first one's no", async () => {
    const { pool, calls } = fakePool(
      [req("302001")],
      [
        { id: "acc1", provider: "mock" },
        { id: "acc2", provider: "porter" },
      ],
    );
    await runQuotePass(registry, { pool, log });
    expect(calls.filter((c) => c.fn === "quote_store")).toHaveLength(1);
  });

  it("does nothing when HYPERLOCAL is off (no claimed requests)", async () => {
    const { pool, calls } = fakePool([], []);
    const s = await runQuotePass(registry, { pool, log });
    expect(s).toEqual({ claimed: 0, stored: 0, failed: 0 });
    expect(calls.some((c) => c.fn === "quote_accounts")).toBe(false);
  });
});
