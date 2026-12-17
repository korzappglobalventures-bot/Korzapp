// link-approved-sellers (RAZORPAY-PLAN S4): what the job asks of the database and the Edge Function, with fakes. No network.
import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { runLinkPass, LINK_PURPOSE } from "./link-approved-sellers.js";
import { INTERNAL_AUTH_HEADER, verifyInternalToken } from "../adapters/internal-auth.js";

const SECRET = "s".repeat(40);
const SERVICE = "service-role-key-DO-NOT-LOG-0123456789";
const S1 = "c4000000-0000-7000-8000-0000000000a1";
const S2 = "c4000000-0000-7000-8000-0000000000a2";
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const pool = (claimed: unknown) => {
  const queries: [string, unknown[] | undefined][] = [];
  return {
    queries,
    pool: {
      connect: async () => ({
        release: vi.fn(),
        query: async (sql: string, params?: unknown[]) => {
          queries.push([sql, params]);
          return { rows: [{ r: claimed }] };
        },
      }),
    },
  };
};

describe("runLinkPass", () => {
  it("claims through the database and calls the function once per seller with a signed token and the service-role bearer", async () => {
    const p = pool([{ seller_id: S1 }, { seller_id: S2 }]);
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) });
      return new Response(JSON.stringify({ ok: true, outcome: "done", state: "under_review" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    const l = log();
    const sum = await runLinkPass({
      supabaseUrl: "https://proj.supabase.co/",
      serviceKey: SERVICE,
      internalSecret: SECRET,
      fetch: fetchImpl,
      pool: p.pool,
      log: l,
      paceMs: 0,
    });
    expect(p.queries[0]![0]).toContain("api.linked_account_claim");
    expect(sum).toMatchObject({ claimed: 2, ran: 2, transientErrors: 0, outcomes: { done: 2 } });
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.url).toBe("https://proj.supabase.co/functions/v1/razorpay-link-seller");
      expect(c.headers.authorization).toBe(`Bearer ${SERVICE}`);
      const v = await verifyInternalToken({
        secrets: [SECRET],
        purpose: LINK_PURPOSE,
        token: c.headers[INTERNAL_AUTH_HEADER],
        body: c.body,
      });
      expect(v).toEqual({ ok: true });
      expect(Object.keys(JSON.parse(c.body)).sort()).toEqual(["request_id", "seller_id"]);
    }
    expect(JSON.stringify(l.info.mock.calls) + JSON.stringify(l.warn.mock.calls)).not.toContain(
      SERVICE,
    );
  });

  it("does nothing when the database claims nothing (feature not approved)", async () => {
    const p = pool([]);
    const fetchImpl = vi.fn();
    const sum = await runLinkPass({
      supabaseUrl: "https://p.co",
      serviceKey: SERVICE,
      internalSecret: SECRET,
      fetch: fetchImpl as unknown as typeof fetch,
      pool: p.pool,
      log: log(),
    });
    expect(sum.claimed).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a refused or lost call is counted and NOT repeated in the same pass; the next seller still runs", async () => {
    const p = pool([{ seller_id: S1 }, { seller_id: S2 }]);
    let n = 0;
    const fetchImpl = (async () => {
      n += 1;
      if (n === 1) return new Response("{}", { status: 502 });
      if (n === 2) throw new TypeError("network");
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const sum = await runLinkPass({
      supabaseUrl: "https://p.co",
      serviceKey: SERVICE,
      internalSecret: SECRET,
      fetch: fetchImpl,
      pool: p.pool,
      log: log(),
      paceMs: 0,
    });
    expect(n).toBe(2);
    expect(sum).toMatchObject({ claimed: 2, ran: 0, transientErrors: 2 });
  });

  it("a bad internal secret never leaves the process (cannot sign)", async () => {
    const p = pool([{ seller_id: S1 }]);
    const fetchImpl = vi.fn();
    const sum = await runLinkPass({
      supabaseUrl: "https://p.co",
      serviceKey: SERVICE,
      internalSecret: "short",
      fetch: fetchImpl as unknown as typeof fetch,
      pool: p.pool,
      log: log(),
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(sum.transientErrors).toBe(1);
  });
});
