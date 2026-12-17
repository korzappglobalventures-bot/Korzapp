// The linked-account status poll (RAZORPAY-PLAN S4): reads only, hands answers to the database, never throws for one bad account and never logs a value.
import { describe, expect, it, vi } from "vitest";
import { linkedAccountsHandler } from "./linked-accounts.js";
import { mapActivation, requirementCodes } from "../adapters/razorpay-linked.js";

const A = {
  seller_id: "c4000000-0000-7000-8000-0000000000a1",
  pa_account_id: "acc_One00000001",
  pa_product_id: "prd_One00000001",
};
const B = {
  seller_id: "c4000000-0000-7000-8000-0000000000a2",
  pa_account_id: "acc_Two00000002",
  pa_product_id: null,
};
const C = {
  seller_id: "c4000000-0000-7000-8000-0000000000a3",
  pa_account_id: "acc_Thr00000003",
  pa_product_id: "prd_Thr00000003",
};

function ctx(list: unknown[]) {
  const q: [string, unknown[] | undefined][] = [];
  return {
    q,
    db: {
      query: async (sql: string, params?: unknown[]) => {
        q.push([sql, params]);
        return { rows: sql.includes("poll_candidates") ? [{ r: list }] : [{ r: {} }] };
      },
    },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  };
}

describe("linkedAccountsHandler", () => {
  it("applies a known status as a poll event, then marks the account polled", async () => {
    const c = ctx([A]);
    const h = linkedAccountsHandler({
      linked: {
        fetchProductStatus: async () => ({
          state: "needs_clarification",
          requirements: [{ field: "kyc.pan", code: "document_missing" }],
        }),
      },
      intervalSeconds: 300,
      paceMs: 0,
    });
    await h.run(c as never);
    const apply = c.q.find(([s]) => s.includes("linked_account_apply_event"))!;
    expect(apply[1]!.slice(1, 3)).toEqual(["acc_One00000001", "needs_clarification"]);
    expect(apply[1]![0]).toMatch(/^poll:c4000000-0000-7000-8000-0000000000a1:/);
    expect(JSON.parse(apply[1]![4] as string)).toEqual([
      { field: "kyc.pan", code: "document_missing" },
    ]);
    expect(c.q.at(-1)![0]).toContain("linked_account_polled");
  });
  it("an unknown provider status leaves the state alone but still marks the account polled", async () => {
    const c = ctx([A]);
    await linkedAccountsHandler({
      linked: { fetchProductStatus: async () => ({ state: null, requirements: [] }) },
      intervalSeconds: 300,
      paceMs: 0,
    }).run(c as never);
    expect(c.q.some(([s]) => s.includes("apply_event"))).toBe(false);
    expect(c.q.at(-1)![0]).toContain("linked_account_polled");
  });
  it("an account with no product yet is not asked about", async () => {
    const c = ctx([B]);
    const fetchProductStatus = vi.fn();
    await linkedAccountsHandler({
      linked: { fetchProductStatus },
      intervalSeconds: 300,
      paceMs: 0,
    }).run(c as never);
    expect(fetchProductStatus).not.toHaveBeenCalled();
    expect(c.q.at(-1)![0]).toContain("linked_account_polled");
  });
  it("one failing account does not stop the others; the pass then reports failure so the poller backs off", async () => {
    const c = ctx([A, C]);
    let n = 0;
    const h = linkedAccountsHandler({
      linked: {
        fetchProductStatus: async () => {
          n += 1;
          if (n === 1) throw new Error("boom with secret-detail");
          return { state: "activated" as const, requirements: [] };
        },
      },
      intervalSeconds: 300,
      paceMs: 0,
    });
    await expect(h.run(c as never)).rejects.toThrow("LinkedPollErrors");
    expect(c.q.filter(([s]) => s.includes("apply_event"))).toHaveLength(1);
    expect(JSON.stringify(c.log.warn.mock.calls)).not.toContain("secret-detail");
  });
  it("does nothing when the database lists nothing", async () => {
    const c = ctx([]);
    await linkedAccountsHandler({
      linked: { fetchProductStatus: vi.fn() },
      intervalSeconds: 300,
      paceMs: 0,
    }).run(c as never);
    expect(c.q).toHaveLength(1);
  });
});

describe("razorpay-linked helpers", () => {
  it("map the provider status and keep codes only", () => {
    expect(mapActivation("requested")).toBe("under_review");
    expect(mapActivation("activated")).toBe("activated");
    expect(mapActivation("weird")).toBeNull();
    expect(
      requirementCodes({
        requirements: [
          { field_reference: "a", reason_code: "b", resolution_url: "http://x" },
          { field_reference: 1 },
        ],
      }),
    ).toEqual([{ field: "a", code: "b" }]);
  });
});
