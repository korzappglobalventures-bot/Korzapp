import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { POLL_CHECKPOINT_MINUTES, pollOpenIntents } from "./poll-open-intents.js";
import { MockProvider } from "../adapters/mock-provider.js";

const provider = new MockProvider("test-secret-0123456789");
const providers = new Map([["mock", provider]]);
const intent = (n: number, p = "mock") => ({
  intent_id: `i${n}`,
  order_id: `o${n}`,
  provider: p,
  provider_order_id: `po${n}`,
  amount_paise: "50000",
});

function fake(rows: unknown[], failOn?: string) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("list_open_intents")) return { rows };
      if (failOn && sql.includes(failOn)) throw new Error("db down");
      return { rows: [{}] };
    }),
  };
  return { pool: { connect: async () => client }, calls, client };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe("pollOpenIntents (skeleton, not scheduled)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("exposes the T+5/15/60 checkpoints", () => {
    expect([...POLL_CHECKPOINT_MINUTES]).toEqual([5, 15, 60]);
  });

  it("applies SUCCESS and FAILED, leaves PENDING alone, reports unknown orders as ambiguous", async () => {
    provider.simulateStatus("po1", {
      status: "SUCCESS",
      providerPaymentId: "pay_1",
      amountPaise: 50000,
      method: "upi",
    });
    provider.simulateStatus("po2", {
      status: "FAILED",
      providerPaymentId: "pay_2",
      failureCode: "declined",
    });
    provider.simulateStatus("po3", { status: "PENDING" });
    // po4: not simulated -> NOT_FOUND
    const f = fake([intent(1), intent(2), intent(3), intent(4)]);
    const l = log();
    const s = await pollOpenIntents(providers, 5, { pool: f.pool, log: l });
    expect(s).toMatchObject({ checked: 4, captured: 1, failed: 1, pending: 1, errors: 0 });
    expect(s.ambiguous).toEqual([
      { intentId: "i4", providerOrderId: "po4", reason: "provider_does_not_know_order" },
    ]);
    expect(f.calls.find(([q]) => q.includes("apply_payment_captured"))![1]).toEqual([
      "mock",
      "po1",
      "pay_1",
      "50000",
      "upi",
    ]);
    expect(f.calls.find(([q]) => q.includes("apply_payment_failed"))![1]).toEqual([
      "mock",
      "po2",
      "pay_2",
      "declined",
    ]);
    expect(f.calls.some(([q]) => /refund/i.test(q))).toBe(false); // never a blind refund
    expect(f.calls[0]![1]).toEqual([5, 100]);
    expect(l.warn).toHaveBeenCalled();
  });

  it("an unknown provider or an unusable amount is ambiguous, a failing intent is counted and does not stop the rest", async () => {
    provider.simulateStatus("po1", {
      status: "SUCCESS",
      providerPaymentId: "pay_1",
      amountPaise: 0,
      method: null,
    });
    provider.simulateStatus("po2", {
      status: "SUCCESS",
      providerPaymentId: "pay_2",
      amountPaise: 50000,
      method: null,
    });
    provider.simulateStatus("po3", {
      status: "FAILED",
      providerPaymentId: null,
      failureCode: null,
    });
    const f = fake([intent(1), intent(5, "other"), intent(2), intent(3)], "apply_payment_captured");
    const s = await pollOpenIntents(providers, 15, { pool: f.pool, log: log() });
    expect(s.ambiguous.map((a) => a.reason).sort()).toEqual([
      "unknown_provider",
      "unusable_amount",
    ]);
    expect(s.errors).toBe(1);
    expect(s.failed).toBe(1);
  });
});
