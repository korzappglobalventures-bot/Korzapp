import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({ loadConfig: () => ({ NODE_ENV: "test" }) }));

import { consumePaymentsOnce, type ProviderRegistry } from "./webhooks.js";
import { MOCK_SIGNATURE_HEADER, MockProvider, signMockBody } from "../adapters/mock-provider.js";

const SECRET = "mock-mock-mock-mock-mock";
const providers: ProviderRegistry = new Map([["mock", new MockProvider(SECRET)]]);

type Msg = { msg_id: string; read_ct: number; message: unknown };
interface Opts {
  seen?: Set<string>;
  applyResult?: string;
  failApply?: boolean;
}
function fake(msgs: Msg[], o: Opts = {}) {
  const seen = o.seen ?? new Set<string>();
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("payments.record_webhook_event")) {
        const verified = sql.includes(", true,");
        const id = String(params?.[1]);
        if (verified && seen.has(id)) return { rows: [{ r: { duplicate: true } }] };
        if (verified) seen.add(id);
        return { rows: [{ r: { duplicate: false, webhook_event_id: 7 } }] };
      }
      if (sql.includes("api.apply_payment_")) {
        if (o.failApply) throw new Error("db down");
        return { rows: [{ r: { result: o.applyResult ?? "captured" } }] };
      }
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls, client };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const cap = (id = "evt_1", amount = 50000) =>
  JSON.stringify({
    id,
    type: "payment.captured",
    data: {
      order_id: "mock_order_x",
      payment_id: "pay_1",
      amount_paise: amount,
      method: "upi",
      card: { pan: "4111" },
    },
  });
const hook = (raw: string, sig = signMockBody(SECRET, raw)) => ({
  kind: "webhook",
  provider: "mock",
  raw_body: raw,
  headers: { [MOCK_SIGNATURE_HEADER.toUpperCase()]: sig },
});
const has = (calls: Array<[string, unknown[] | undefined]>, frag: string) =>
  calls.some(([s]) => s.includes(frag));
const count = (calls: Array<[string, unknown[] | undefined]>, frag: string) =>
  calls.filter(([s]) => s.includes(frag)).length;

describe("payments webhook consumer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("verified captured webhook: records (redacted), applies, marks processed, archives, commits", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(cap()) }]);
    expect(await consumePaymentsOnce(providers, f.pool, log())).toBe(1);
    const rec = f.calls.find(([s]) => s.includes("record_webhook_event"))!;
    expect(rec[1]![0]).toBe("mock");
    expect(rec[1]![1]).toBe("evt_1");
    expect(String(rec[1]![3])).not.toContain("4111"); // redacted payload only
    const apply = f.calls.find(([s]) => s.includes("apply_payment_captured"))!;
    expect(apply[1]).toEqual(["mock", "mock_order_x", "pay_1", "50000", "upi"]);
    expect(f.calls.find(([s]) => s.includes("mark_webhook_event"))![1]).toEqual(["7", "processed"]);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
    expect(f.calls.map(([s]) => s)).toContain("commit");
  });

  it("bad signature: nothing applied, the body is not stored, recorded as unverified, archived", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(cap(), "0".repeat(64)) }]);
    const l = log();
    await consumePaymentsOnce(providers, f.pool, l);
    expect(has(f.calls, "apply_payment_")).toBe(false);
    const rec = f.calls.find(([s]) => s.includes("record_webhook_event"))!;
    expect(rec[0]).toContain("false");
    expect(String(rec[1]![1])).toMatch(/^unverified:[0-9a-f]{64}$/);
    expect(String(rec[1]![3])).not.toContain("4111");
    expect(count(f.calls, "pgmq.archive")).toBe(1);
    expect(l.warn).toHaveBeenCalled();
  });

  it("missing signature header is treated as a bad signature", async () => {
    const f = fake([
      {
        msg_id: "1",
        read_ct: 1,
        message: { kind: "webhook", provider: "mock", raw_body: cap(), headers: {} },
      },
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_payment_")).toBe(false);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  it("duplicate event: archived, not applied", async () => {
    const f = fake([{ msg_id: "1", read_ct: 2, message: hook(cap("evt_dup")) }], {
      seen: new Set(["evt_dup"]),
    });
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_payment_")).toBe(false);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  it("failed webhook calls apply_payment_failed", async () => {
    const raw = JSON.stringify({
      id: "evt_f",
      type: "payment.failed",
      data: { order_id: "mock_order_x", payment_id: "pay_f", failure_code: "declined" },
    });
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(raw) }], { applyResult: "failed" });
    await consumePaymentsOnce(providers, f.pool, log());
    expect(f.calls.find(([s]) => s.includes("apply_payment_failed"))![1]).toEqual([
      "mock",
      "mock_order_x",
      "pay_f",
      "declined",
    ]);
  });

  it("unknown event type is recorded, marked ignored, applied to nothing", async () => {
    const raw = JSON.stringify({ id: "evt_o", type: "dispute.opened", data: {} });
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(raw) }]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_payment_")).toBe(false);
    expect(has(f.calls, "apply_refund_")).toBe(false);
    expect(f.calls.find(([s]) => s.includes("mark_webhook_event"))![1]).toEqual(["7", "ignored"]);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  const refundHook = (id: string, type: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ id, type, data: { pa_refund_id: "mock_rf_k", ...extra } });

  it("refund.processed webhook calls apply_refund_event, marks processed, archives, commits", async () => {
    const f = fake([
      { msg_id: "1", read_ct: 1, message: hook(refundHook("evt_rp", "refund.processed")) },
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(f.calls.find(([s]) => s.includes("apply_refund_event"))![1]).toEqual([
      "mock",
      "processed",
      "mock_rf_k",
      null,
      null,
      null,
      null,
    ]);
    expect(f.calls.find(([s]) => s.includes("mark_webhook_event"))![1]).toEqual(["7", "processed"]);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
    expect(f.calls.map(([s]) => s)).toContain("commit");
  });

  it("refund.failed webhook calls apply_refund_event with the failure code", async () => {
    const raw = refundHook("evt_rf", "refund.failed", { failure_code: "declined" });
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(raw) }]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(f.calls.find(([s]) => s.includes("apply_refund_event"))![1]).toEqual([
      "mock",
      "failed",
      "mock_rf_k",
      null,
      null,
      null,
      "declined",
    ]);
  });

  it("refund webhook with a bad signature applies nothing", async () => {
    const raw = refundHook("evt_bad", "refund.processed");
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(raw, "0".repeat(64)) }]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_refund_")).toBe(false);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  it("duplicate refund webhook is archived without applying", async () => {
    const f = fake(
      [{ msg_id: "1", read_ct: 2, message: hook(refundHook("evt_rd", "refund.processed")) }],
      { seen: new Set(["evt_rd"]) },
    );
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_refund_")).toBe(false);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  it("refund webhook without pa_refund_id is unreadable: sent to the DLQ", async () => {
    const raw = JSON.stringify({ id: "evt_np", type: "refund.processed", data: {} });
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(raw) }]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "apply_refund_")).toBe(false);
    expect(f.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "payments_dlq")).toBe(
      true,
    );
  });

  it("malformed message, unknown provider and verified-but-unreadable body go to the DLQ and do not stop the batch", async () => {
    const unreadable = "{not json";
    const f = fake([
      { msg_id: "1", read_ct: 1, message: { kind: "webhook", provider: "mock" } },
      { msg_id: "2", read_ct: 1, message: { ...hook(cap()), provider: "nope" } },
      { msg_id: "3", read_ct: 1, message: hook(unreadable) },
      { msg_id: "4", read_ct: 1, message: hook(cap("evt_ok")) },
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(
      f.calls.filter(([s, p]) => s.includes("pgmq.send") && p?.[0] === "payments_dlq"),
    ).toHaveLength(3);
    expect(has(f.calls, "apply_payment_captured")).toBe(true); // message 4 still processed
  });

  it("outbox events and other non-webhook messages on the lane are archived without action", async () => {
    const f = fake([
      {
        msg_id: "1",
        read_ct: 1,
        message: { event_id: 1, event_type: "payment.captured", payload: {} },
      },
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(has(f.calls, "payments.record_webhook_event")).toBe(false);
    expect(count(f.calls, "pgmq.archive")).toBe(1);
  });

  it("apply error rolls back (message stays for redelivery); past MAX_READS it goes to the DLQ", async () => {
    const retry = fake([{ msg_id: "1", read_ct: 1, message: hook(cap()) }], { failApply: true });
    await consumePaymentsOnce(providers, retry.pool, log());
    expect(retry.calls.map(([s]) => s)).toContain("rollback");
    expect(count(retry.calls, "pgmq.archive")).toBe(0);

    const dead = fake([{ msg_id: "1", read_ct: 6, message: hook(cap()) }], { failApply: true });
    await consumePaymentsOnce(providers, dead.pool, log());
    expect(dead.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "payments_dlq")).toBe(
      true,
    );
    expect(count(dead.calls, "pgmq.archive")).toBe(1);
  });

  it("flags finance-attention results with a warning", async () => {
    const f = fake([{ msg_id: "1", read_ct: 1, message: hook(cap()) }], {
      applyResult: "amount_mismatch",
    });
    const l = log();
    await consumePaymentsOnce(providers, f.pool, l);
    expect(l.warn.mock.calls.some(([, m]) => String(m).includes("finance attention"))).toBe(true);
  });
});
