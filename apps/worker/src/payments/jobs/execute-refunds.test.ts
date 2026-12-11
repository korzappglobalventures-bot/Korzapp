import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { executeRefundsOnce, type OpenRefund } from "./execute-refunds.js";
import { MockProvider } from "../adapters/mock-provider.js";
import type { PaymentProvider } from "../adapters/provider.js";

const mock = new MockProvider("mock-mock-mock-mock-mock");
const providers = new Map<string, PaymentProvider>([["mock", mock]]);
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const refund = (o: Partial<OpenRefund> = {}): OpenRefund => ({
  refund_id: "11111111-1111-1111-1111-111111111111",
  intent_id: "22222222-2222-2222-2222-222222222222",
  provider: "mock",
  provider_payment_id: "pay_1",
  amount_paise: 5000,
  status: "initiated",
  pa_refund_id: null,
  idempotency_key: "key-key-key",
  initiated_at: "2026-01-01T00:00:00Z",
  ...o,
});

function fakeDb(list: OpenRefund[]) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("list_open_refunds")) return { rows: [{ r: list }] };
      return { rows: [{}] };
    }),
  };
  const of = (frag: string) => calls.filter(([s]) => s.includes(frag));
  return { db, calls, of };
}

describe("executeRefundsOnce", () => {
  it("empty list: nothing happens", async () => {
    const f = fakeDb([]);
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(s.checked).toBe(0);
    expect(f.calls).toHaveLength(1);
  });

  it("initiated: createRefund with the idempotency key, mark pending, then the next pass applies processed", async () => {
    const spy = vi.spyOn(mock, "createRefund");
    const f = fakeDb([refund()]);
    const s1 = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(spy).toHaveBeenCalledWith({
      providerPaymentId: "pay_1",
      refundKey: "key-key-key",
      amountPaise: 5000,
    });
    expect(f.of("mark_refund_pending")[0]![1]).toEqual([
      "11111111-1111-1111-1111-111111111111",
      "mock_rf_key-key-key",
    ]);
    expect(f.of("apply_refund_")).toHaveLength(0);
    expect(s1.pending).toBe(1);

    const g = fakeDb([refund({ status: "pending", pa_refund_id: "mock_rf_key-key-key" })]);
    const s2 = await executeRefundsOnce({ db: g.db, providers, logger: log() });
    expect(g.of("apply_refund_processed")[0]![1]).toEqual(["mock", "mock_rf_key-key-key"]);
    expect(g.of("createRefund")).toHaveLength(0);
    expect(s2.processed).toBe(1);
    spy.mockRestore();
  });

  it("already pending: no create, no mark; status polled and applied", async () => {
    const spy = vi.spyOn(mock, "createRefund");
    const f = fakeDb([refund({ status: "pending", pa_refund_id: "mock_rf_abc" })]);
    await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(spy).not.toHaveBeenCalled();
    expect(f.of("mark_refund_pending")).toHaveLength(0);
    expect(f.of("apply_refund_processed")).toHaveLength(1);
    spy.mockRestore();
  });

  it("provider declines at creation: marked pending, then apply_refund_failed with the code", async () => {
    const f = fakeDb([refund({ amount_paise: "1" })]);
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(f.of("mark_refund_pending")).toHaveLength(1);
    expect(f.of("apply_refund_failed")[0]![1]).toEqual([
      "mock",
      "mock_rf_key-key-key",
      "mock_refund_declined",
    ]);
    expect(s.failed).toBe(1);
  });

  it("failed status on a pending refund applies the failure code", async () => {
    const f = fakeDb([refund({ status: "pending", pa_refund_id: "mock_rf_x" })]);
    const failing: PaymentProvider = Object.assign(Object.create(mock) as PaymentProvider, {
      fetchRefundStatus: () => Promise.resolve({ status: "failed" as const, failureCode: "bank" }),
    });
    await executeRefundsOnce({ db: f.db, providers: new Map([["mock", failing]]), logger: log() });
    expect(f.of("apply_refund_failed")[0]![1]).toEqual(["mock", "mock_rf_x", "bank"]);
  });

  it("a provider error for one refund does not stop the others and is logged without details", async () => {
    const boom: PaymentProvider = Object.assign(Object.create(mock) as PaymentProvider, {
      createRefund: (i: { refundKey: string }) =>
        i.refundKey === "bad-bad-bad"
          ? Promise.reject(new TypeError("provider down"))
          : mock.createRefund({ providerPaymentId: "p", refundKey: i.refundKey, amountPaise: 9 }),
    });
    const f = fakeDb([
      refund({ refund_id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", idempotency_key: "bad-bad-bad" }),
      refund({ refund_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", idempotency_key: "ok-ok-ok" }),
    ]);
    const l = log();
    const s = await executeRefundsOnce({
      db: f.db,
      providers: new Map([["mock", boom]]),
      logger: l,
    });
    expect(s.errors).toBe(1);
    expect(s.pending).toBe(1);
    expect(f.of("mark_refund_pending")).toHaveLength(1);
    const [fields] = l.error.mock.calls[0] as [Record<string, unknown>, string];
    expect(fields["refund_id"]).toBe("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    expect(fields["error_class"]).toBe("TypeError");
  });

  it("unknown provider is an error for that refund only", async () => {
    const f = fakeDb([refund({ provider: "nope" })]);
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(s.errors).toBe(1);
  });
});
