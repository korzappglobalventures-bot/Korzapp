import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import { executeRefundsOnce, type OpenRefund } from "./execute-refunds.js";
import { refundWithReversal } from "./refund-with-reversal.js";
import { MockProvider } from "../adapters/mock-provider.js";
import {
  type CreateRefundInput,
  type FoundRefund,
  type PaymentProvider,
  type ProviderRefundStatus,
  ProviderRefundError,
} from "../adapters/provider.js";
import { RazorpayApiError } from "../adapters/razorpay-http.js";

const mock = new MockProvider("mock-mock-mock-mock-mock");
const providers = new Map<string, PaymentProvider>([["mock", mock]]);
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const REFUND_ID = "11111111-1111-1111-1111-111111111111";
const refund = (o: Partial<OpenRefund> = {}): OpenRefund => ({
  refund_id: REFUND_ID,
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

/** A refund row as api.refund_work_list gives it for a real provider. */
const WIRE = "rf" + "ab".repeat(16);
const real = (o: Partial<OpenRefund> = {}): OpenRefund =>
  refund({
    provider: "razorpay",
    reason: "return",
    call_no: 1,
    action_key: "key-key-key",
    wire_key: WIRE,
    wire_kind: "rf",
    speed: null,
    provider_disabled: false,
    action_status: null,
    action_age_seconds: null,
    action_provider_id: null,
    action_result_code: null,
    ...o,
  });

function fakeDb(list: OpenRefund[], opts: { dupes?: string[]; failOn?: string } = {}) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (opts.failOn && sql.includes(opts.failOn)) throw new Error("db down");
      if (sql.includes("refund_work_list")) return { rows: [{ r: list }] };
      if (sql.includes("duplicate_refund_candidates"))
        return { rows: [{ r: (opts.dupes ?? []).map((a) => ({ attempt_id: a })) }] };
      return { rows: [{}] };
    }),
  };
  const of = (frag: string) => calls.filter(([s]) => s.includes(frag));
  return { db, calls, of };
}

/** A provider named razorpay whose calls are scripted; refunds are kept by wire key like Razorpay's idempotency header does. */
function fakeRazorpay(
  o: {
    create?: (i: CreateRefundInput) => Promise<{ paRefundId: string } & ProviderRefundStatus>;
    find?: FoundRefund | null;
    status?: ProviderRefundStatus;
  } = {},
) {
  const byKey = new Map<string, { paRefundId: string } & ProviderRefundStatus>();
  const order: string[] = [];
  const createRefund = vi.fn(async (i: CreateRefundInput) => {
    order.push("create");
    if (o.create) return o.create(i);
    const key = i.wireKey ?? i.refundKey;
    const hit = byKey.get(key);
    if (hit) return hit;
    const made = { paRefundId: `rfnd_${byKey.size + 1}`, status: "pending" as const };
    byKey.set(key, made);
    return made;
  });
  const findRefund = vi.fn(async () => {
    order.push("find");
    return o.find ?? null;
  });
  const fetchRefundStatus = vi.fn(
    async (): Promise<ProviderRefundStatus> => o.status ?? { status: "pending" },
  );
  const p = {
    name: "razorpay",
    createOrder: vi.fn(),
    verifyWebhookSignature: vi.fn(),
    parseWebhook: vi.fn(),
    fetchPaymentStatus: vi.fn(),
    createRefund,
    fetchRefundStatus,
    findRefund,
  } as unknown as PaymentProvider;
  return {
    p,
    createRefund,
    findRefund,
    fetchRefundStatus,
    order,
    registry: new Map([["razorpay", p]]),
  };
}

describe("executeRefundsOnce (mock provider)", () => {
  it("empty list: nothing happens beyond the two reads", async () => {
    const f = fakeDb([]);
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(s.checked).toBe(0);
    expect(f.calls).toHaveLength(2);
    expect(f.of("duplicate_refund_candidates")).toHaveLength(1);
    expect(f.of("refund_work_list")).toHaveLength(1);
  });

  it("initiated: createRefund with the idempotency key, mark pending, then the next pass applies processed", async () => {
    const spy = vi.spyOn(mock, "createRefund");
    const f = fakeDb([refund()]);
    const s1 = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(spy).toHaveBeenCalledWith({
      providerPaymentId: "pay_1",
      refundKey: "key-key-key",
      amountPaise: 5000,
      notes: { korza_refund_id: REFUND_ID },
    });
    expect(f.of("mark_refund_pending")[0]![1]).toEqual([REFUND_ID, "mock_rf_key-key-key"]);
    expect(f.of("apply_refund_")).toHaveLength(0);
    expect(f.of("provider_action")).toHaveLength(0); // the dev mock has no action row
    expect(s1.pending).toBe(1);

    const g = fakeDb([refund({ status: "pending", pa_refund_id: "mock_rf_key-key-key" })]);
    const s2 = await executeRefundsOnce({ db: g.db, providers, logger: log() });
    expect(g.of("apply_refund_processed")[0]![1]).toEqual(["mock", "mock_rf_key-key-key"]);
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

  it("provider declines at creation: marked pending, then apply_refund_failed with the code (mock keeps the old meaning)", async () => {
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

describe("executeRefundsOnce (real provider: action row, wire key, refusals)", () => {
  it("intends the action BEFORE the call, sends wire key as header key and receipt with notes and speed, resolves done, marks pending", async () => {
    const z = fakeRazorpay();
    const f = fakeDb([real({ speed: "optimum", attempt_id: "att-1" })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(s.pending).toBe(1);
    const sqls = f.calls.map(([q]) => q);
    const iIntend = sqls.findIndex((q) => q.includes("provider_action_intend"));
    const iResolve = sqls.findIndex((q) => q.includes("provider_action_resolve"));
    const iMark = sqls.findIndex((q) => q.includes("mark_refund_pending"));
    expect(iIntend).toBeGreaterThan(-1);
    expect(iIntend).toBeLessThan(iResolve); // written before the call, resolved after it
    expect(iResolve).toBeLessThan(iMark);
    expect(f.of("provider_action_intend")[0]![1]).toEqual(["key-key-key", "rf", "razorpay"]);
    expect(z.createRefund).toHaveBeenCalledWith({
      providerPaymentId: "pay_1",
      refundKey: "key-key-key",
      amountPaise: 5000,
      notes: { korza_refund_id: REFUND_ID },
      wireKey: WIRE,
      receipt: WIRE,
      speed: "optimum",
      attemptId: "att-1",
    });
    expect(f.of("provider_action_resolve")[0]![1]).toEqual([
      "key-key-key",
      "done",
      "rfnd_1",
      "pending",
    ]);
    expect(f.of("mark_refund_pending")[0]![1]).toEqual([REFUND_ID, "rfnd_1"]);
  });

  it("with no speed row nothing is sent (no value is invented)", async () => {
    const z = fakeRazorpay();
    await executeRefundsOnce({
      db: fakeDb([real()]).db,
      providers: z.registry,
      logger: log(),
    });
    expect(Object.keys(z.createRefund.mock.calls[0]![0])).not.toContain("speed");
  });

  it("the same refund sent twice (two workers, a retry) returns the same provider refund: one refund at the provider", async () => {
    const z = fakeRazorpay();
    const a = fakeDb([real()]);
    const b = fakeDb([real()]);
    await executeRefundsOnce({ db: a.db, providers: z.registry, logger: log() });
    await executeRefundsOnce({ db: b.db, providers: z.registry, logger: log() });
    expect(z.createRefund).toHaveBeenCalledTimes(2);
    const keys = z.createRefund.mock.calls.map(([i]) => i.wireKey);
    expect(keys[0]).toBe(keys[1]); // identical header and body
    expect(a.of("mark_refund_pending")[0]![1]).toEqual(b.of("mark_refund_pending")[0]![1]); // same refund id
  });

  it("provider answers processed at once: marked pending, then applied", async () => {
    const z = fakeRazorpay({ create: async () => ({ paRefundId: "rfnd_9", status: "processed" }) });
    const f = fakeDb([real()]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(s.processed).toBe(1);
    expect(f.of("apply_refund_processed")[0]![1]).toEqual(["razorpay", "rfnd_9"]);
  });

  it("crash after the provider answered (action row still 'intended', refund still initiated): FETCHES our refund and does not call again", async () => {
    const z = fakeRazorpay({ find: { paRefundId: "rfnd_found", status: "pending" } });
    const f = fakeDb([real({ action_status: "intended", action_age_seconds: 600 })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.findRefund).toHaveBeenCalledWith({
      providerPaymentId: "pay_1",
      receipt: WIRE,
      korzaRefundId: REFUND_ID,
    });
    expect(z.createRefund).not.toHaveBeenCalled();
    expect(f.of("provider_action_resolve")[0]![1]).toEqual([
      "key-key-key",
      "done",
      "rfnd_found",
      "adopted",
    ]);
    expect(f.of("mark_refund_pending")[0]![1]).toEqual([REFUND_ID, "rfnd_found"]);
    expect(s.pending).toBe(1);
  });

  it("crash, and the provider holds nothing: fetch first, then the same call again (same wire key)", async () => {
    const z = fakeRazorpay({ find: null });
    const f = fakeDb([real({ action_status: "unknown", action_age_seconds: 600 })]);
    await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.order).toEqual(["find", "create"]);
    expect(z.createRefund.mock.calls[0]![0].wireKey).toBe(WIRE);
  });

  it("an action that is only seconds old may still be running: nothing is called", async () => {
    const z = fakeRazorpay();
    const f = fakeDb([real({ action_status: "intended", action_age_seconds: 20 })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.createRefund).not.toHaveBeenCalled();
    expect(z.findRefund).not.toHaveBeenCalled();
    expect(s.pending).toBe(1);
  });

  it("crash after the action was resolved done but before mark_refund_pending: marks it and polls", async () => {
    const z = fakeRazorpay({ status: { status: "processed" } });
    const f = fakeDb([real({ action_status: "done", action_provider_id: "rfnd_7" })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.createRefund).not.toHaveBeenCalled();
    expect(f.of("mark_refund_pending")[0]![1]).toEqual([REFUND_ID, "rfnd_7"]);
    expect(f.of("apply_refund_processed")[0]![1]).toEqual(["razorpay", "rfnd_7"]);
    expect(s.processed).toBe(1);
  });

  it("not enough balance at the provider: the action is failed, the refund waits for float (not manual, not retried blind)", async () => {
    const z = fakeRazorpay({
      create: async () =>
        Promise.reject(new ProviderRefundError("insufficient_balance", "BAD_REQUEST_ERROR")),
    });
    const f = fakeDb([real()]);
    const l = log();
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: l });
    expect(s.held).toBe(1);
    expect(f.of("provider_action_resolve")[0]![1]).toEqual([
      "key-key-key",
      "failed",
      null,
      "insufficient_balance",
    ]);
    expect(f.of("refund_hold_awaiting_float")[0]![1]).toEqual([REFUND_ID]);
    expect(f.of("refund_mark_manual")).toHaveLength(0);
    expect(f.of("mark_refund_pending")).toHaveLength(0);
    expect(l.error).toHaveBeenCalled(); // the alert
  });

  it("crash after the refusal was recorded but before the state changed: the next pass finishes it without calling", async () => {
    const z = fakeRazorpay();
    const f = fakeDb([
      real({ action_status: "failed", action_result_code: "insufficient_balance" }),
    ]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.createRefund).not.toHaveBeenCalled();
    expect(f.of("refund_hold_awaiting_float")).toHaveLength(1);
    expect(s.held).toBe(1);
  });

  it("a payment the provider cannot refund (older than its limit): the finance desk, with the reason", async () => {
    const z = fakeRazorpay({
      create: async () => Promise.reject(new ProviderRefundError("not_refundable", null)),
    });
    const f = fakeDb([real()]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(s.held).toBe(1);
    expect(f.of("refund_mark_manual")[0]![1]).toEqual([REFUND_ID, "not_refundable"]);
    expect(f.of("refund_hold_awaiting_float")).toHaveLength(0);
  });

  it("'already refunded': if the refund is ours it is adopted; if not, the finance desk checks", async () => {
    const refused = async () => Promise.reject(new ProviderRefundError("already_refunded", null));
    const ours = fakeRazorpay({
      create: refused,
      find: { paRefundId: "rfnd_ours", status: "processed" },
    });
    const a = fakeDb([real()]);
    const sa = await executeRefundsOnce({ db: a.db, providers: ours.registry, logger: log() });
    expect(a.of("mark_refund_pending")[0]![1]).toEqual([REFUND_ID, "rfnd_ours"]);
    expect(sa.processed).toBe(1);

    const other = fakeRazorpay({ create: refused, find: null });
    const b = fakeDb([real()]);
    const sb = await executeRefundsOnce({ db: b.db, providers: other.registry, logger: log() });
    expect(b.of("refund_mark_manual")[0]![1]).toEqual([REFUND_ID, "already_refunded"]);
    expect(sb.held).toBe(1);
  });

  it("a network failure or a 5xx is an unknown outcome: the action goes 'unknown', the error is counted, nothing else changes", async () => {
    const z = fakeRazorpay({
      create: async () =>
        Promise.reject(new RazorpayApiError(0, "NETWORK_ERROR", null, null, null, null, null)),
    });
    const f = fakeDb([real()]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(s.errors).toBe(1);
    expect(f.of("provider_action_resolve")[0]![1]).toEqual(["key-key-key", "unknown", null, null]);
    expect(f.of("mark_refund_pending")).toHaveLength(0);
    expect(f.of("refund_mark_manual")).toHaveLength(0);
  });

  it("the kill switch sends a real-provider refund to the finance desk without calling the provider", async () => {
    const z = fakeRazorpay();
    const f = fakeDb([real({ provider_disabled: true })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(z.createRefund).not.toHaveBeenCalled();
    expect(f.of("refund_mark_manual")[0]![1]).toEqual([REFUND_ID, "provider_disabled"]);
    expect(s.held).toBe(1);
  });

  it("a refund the provider reports failed becomes MANUAL through apply_refund_event, not a dropped 'failed'", async () => {
    const z = fakeRazorpay({ status: { status: "failed", failureCode: "refund_failed" } });
    const f = fakeDb([real({ status: "pending", pa_refund_id: "rfnd_5" })]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(f.of("apply_refund_event")[0]![1]).toEqual([
      "razorpay",
      "rfnd_5",
      REFUND_ID,
      "refund_failed",
    ]);
    expect(f.of("apply_refund_failed")).toHaveLength(0);
    expect(s.held).toBe(1);
  });

  it("a feed row without its wire key is refused instead of guessed", async () => {
    const z = fakeRazorpay();
    const { wire_key: _w, ...rest } = real();
    void _w;
    const f = fakeDb([rest as OpenRefund]);
    const s = await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(s.errors).toBe(1);
    expect(z.createRefund).not.toHaveBeenCalled();
  });
});

describe("duplicate payments", () => {
  it("each duplicate without a refund gets api.request_duplicate_refund; one failing does not stop the next", async () => {
    const f = fakeDb([], { dupes: ["att-1", "att-2"] });
    const orig = f.db.query.getMockImplementation()!;
    f.db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes("request_duplicate_refund") && params?.[0] === "att-1") {
        f.calls.push([sql, params]);
        throw new Error("invalid_state");
      }
      return orig(sql, params);
    });
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(f.of("request_duplicate_refund").map(([, p]) => p![0])).toEqual(["att-1", "att-2"]);
    expect(s.duplicates).toBe(1);
    expect(s.errors).toBe(1);
  });

  it("a duplicate-payment refund is sent with kind rd and its attempt id, to its own payment", async () => {
    const z = fakeRazorpay();
    const wk = "rd" + "cd".repeat(16);
    const f = fakeDb([
      real({
        reason: "duplicate",
        attempt_id: "att-1",
        provider_payment_id: "pay_dup",
        wire_key: wk,
        wire_kind: "rd",
        action_key: "rf_dup_att-1",
      }),
    ]);
    await executeRefundsOnce({ db: f.db, providers: z.registry, logger: log() });
    expect(f.of("provider_action_intend")[0]![1]).toEqual(["rf_dup_att-1", "rd", "razorpay"]);
    const i = z.createRefund.mock.calls[0]![0];
    expect(i.providerPaymentId).toBe("pay_dup");
    expect(i.attemptId).toBe("att-1");
    expect(i.wireKey).toBe(wk);
  });

  it("a failed duplicate list is logged and the open refunds are still processed", async () => {
    const f = fakeDb([refund()], { failOn: "duplicate_refund_candidates" });
    const s = await executeRefundsOnce({ db: f.db, providers, logger: log() });
    expect(s.checked).toBe(1);
  });
});

describe("refundWithReversal (S3 stub)", () => {
  it("only refunds: the provider's createRefund is called with the input, nothing else", async () => {
    const z = fakeRazorpay();
    const input: CreateRefundInput = { providerPaymentId: "p", refundKey: "k", amountPaise: 1 };
    await refundWithReversal(z.p, input, { refundId: REFUND_ID, shipmentId: "s1" });
    expect(z.createRefund).toHaveBeenCalledWith(input);
    expect(z.order).toEqual(["create"]);
  });
});
