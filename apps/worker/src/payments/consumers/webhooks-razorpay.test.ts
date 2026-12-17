// Razorpay through the existing payments consumer: the same message shape the pa-webhook Edge Function enqueues.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({ loadConfig: () => ({ NODE_ENV: "test" }) }));

import { buildProviderRegistry, consumePaymentsOnce, type ProviderRegistry } from "./webhooks.js";
import { RazorpayProvider } from "../adapters/razorpay-provider.js";
import { FAKE_SECRET, FAKE_SECRET_OLD, events, signed } from "../adapters/razorpay-fixtures.js";

const providers = (secrets: string[]): ProviderRegistry =>
  new Map([
    [
      "razorpay",
      new RazorpayProvider({ keyId: "rzp_test_AAAAAA", keySecret: "s", webhookSecrets: secrets }),
    ],
  ]);

type Msg = { msg_id: string; read_ct: number; message: unknown };
function fake(msgs: Msg[], seen = new Set<string>()) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("payments.record_webhook_event")) {
        const verified = sql.includes(", true,");
        const id = String(params?.[1]);
        if (verified && seen.has(`${params?.[0]}:${id}`))
          return { rows: [{ r: { duplicate: true } }] };
        if (verified) seen.add(`${params?.[0]}:${id}`);
        return { rows: [{ r: { duplicate: false, webhook_event_id: 9 } }] };
      }
      if (sql.includes("api.apply_")) return { rows: [{ r: { result: "ok" } }] };
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const msg = async (
  body: unknown,
  secret = FAKE_SECRET,
  eventId = "evt_1",
  id = "1",
): Promise<Msg> => {
  const s = await signed(body, secret, eventId);
  return {
    msg_id: id,
    read_ct: 1,
    message: { kind: "webhook", provider: "razorpay", raw_body: s.raw, headers: s.headers },
  };
};
const applied = (calls: Array<[string, unknown[] | undefined]>) =>
  calls.filter(([s]) => s.includes("api.apply_"));
const archived = (calls: Array<[string, unknown[] | undefined]>) =>
  calls.filter(([s]) => s.includes("pgmq.archive")).length;

describe("razorpay webhooks through the consumer", () => {
  beforeEach(() => vi.clearAllMocks());

  it("a signed payment.captured is recorded under the event-id header and applied", async () => {
    const f = fake([await msg(events.captured())]);
    await consumePaymentsOnce(providers([FAKE_SECRET]), f.pool, log());
    const rec = f.calls.find(([s]) => s.includes("record_webhook_event"))!;
    expect(rec[1]![0]).toBe("razorpay");
    expect(rec[1]![1]).toBe("evt_1");
    expect(applied(f.calls)[0]![1]).toEqual([
      "razorpay",
      "order_FAKE00000000001",
      "pay_FAKE000000000001",
      "50000",
      "upi",
    ]);
    expect(archived(f.calls)).toBe(1);
  });

  it("a tampered or re-serialised body is evidence only, never applied", async () => {
    const m = await msg(events.captured());
    const body = m.message as { raw_body: string };
    body.raw_body = JSON.stringify(JSON.parse(body.raw_body), null, 2);
    const f = fake([m]);
    await consumePaymentsOnce(providers([FAKE_SECRET]), f.pool, log());
    expect(applied(f.calls)).toHaveLength(0);
    expect(String(f.calls.find(([s]) => s.includes("record_webhook_event"))![1]![1])).toMatch(
      /^unverified:/,
    );
    expect(archived(f.calls)).toBe(1);
  });

  it("duplicate event id: the second delivery is archived, not applied", async () => {
    const seen = new Set<string>();
    const a = fake([await msg(events.captured(), FAKE_SECRET, "evt_same", "1")], seen);
    await consumePaymentsOnce(providers([FAKE_SECRET]), a.pool, log());
    const b = fake([await msg(events.captured(), FAKE_SECRET, "evt_same", "2")], seen);
    await consumePaymentsOnce(providers([FAKE_SECRET]), b.pool, log());
    expect(applied(a.calls)).toHaveLength(1);
    expect(applied(b.calls)).toHaveLength(0);
    expect(archived(b.calls)).toBe(1);
  });

  it("out of order: refund.processed, then payment.failed, then payment.captured are all taken in arrival order without error", async () => {
    const f = fake([
      await msg(events.refundEvent("refund.processed"), FAKE_SECRET, "evt_a", "1"),
      await msg(events.failed(), FAKE_SECRET, "evt_b", "2"),
      await msg(events.captured(), FAKE_SECRET, "evt_c", "3"),
    ]);
    const l = log();
    expect(await consumePaymentsOnce(providers([FAKE_SECRET]), f.pool, l)).toBe(3);
    expect(applied(f.calls).map(([s]) => /apply_(\w+)\(/.exec(s)![1])).toEqual([
      "refund_event",
      "payment_failed",
      "payment_captured",
    ]);
    expect(l.error).not.toHaveBeenCalled(); // ordering is the database state machine's job (a later failure never undoes a capture)
    expect(archived(f.calls)).toBe(3);
  });

  it("refund.created and refund.processed carry our notes id and receipt, so they match a refund whose provider id is not stored yet", async () => {
    const f = fake([
      await msg(
        events.refundEvent("refund.created", { status: "pending" }),
        FAKE_SECRET,
        "evt_rc",
        "1",
      ),
      await msg(events.refundEvent("refund.processed"), FAKE_SECRET, "evt_rp", "2"),
      await msg(
        events.refundEvent("refund.failed", { status: "failed" }),
        FAKE_SECRET,
        "evt_rf",
        "3",
      ),
    ]);
    await consumePaymentsOnce(providers([FAKE_SECRET]), f.pool, log());
    const calls = applied(f.calls).map(([, p]) => p);
    expect(calls.map((p) => p?.[1])).toEqual(["created", "processed", "failed"]);
    for (const p of calls) {
      expect(p?.[0]).toBe("razorpay");
      expect(p?.[2]).toBe("rfnd_FAKE000000000001");
      expect(p?.[3]).toBe("11111111-1111-7111-8111-111111111111"); // notes.korza_refund_id
      expect(p?.[4]).toBe("rfFAKE0000000000000000000000000001"); // receipt
      expect(p?.[5]).toBe("5000"); // amount, checked against ours by the database
    }
    expect(calls[2]?.[6]).toBe("refund_failed");
    expect(archived(f.calls)).toBe(3);
  });

  it("rotation: old and new secret both verify while both are listed; the old one stops after it is removed", async () => {
    const oldSigned = await msg(events.captured(), FAKE_SECRET_OLD, "evt_o", "1");
    const both = fake([oldSigned]);
    await consumePaymentsOnce(providers([FAKE_SECRET, FAKE_SECRET_OLD]), both.pool, log());
    expect(applied(both.calls)).toHaveLength(1);
    const after = fake([await msg(events.captured(), FAKE_SECRET_OLD, "evt_p", "2")]);
    await consumePaymentsOnce(providers([FAKE_SECRET]), after.pool, log());
    expect(applied(after.calls)).toHaveLength(0);
  });

  it("a verified body with no event-id header cannot be deduped: dead-lettered, not applied", async () => {
    const m = await msg(events.captured());
    delete (m.message as { headers: Record<string, string> }).headers["x-razorpay-event-id"];
    const f = fake([m]);
    await consumePaymentsOnce(providers([FAKE_SECRET]), f.pool, log());
    expect(applied(f.calls)).toHaveLength(0);
    expect(f.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "payments_dlq")).toBe(
      true,
    );
  });
});

describe("provider registry", () => {
  const base = { NODE_ENV: "test" as const, MOCK_PA_WEBHOOK_SECRET: undefined };
  it("registers razorpay only with key, secret and webhook secrets; live keys and a test key in production refuse to start", () => {
    expect(
      buildProviderRegistry({
        ...base,
        RAZORPAY_KEY_ID: undefined,
        RAZORPAY_KEY_SECRET: undefined,
        RAZORPAY_WEBHOOK_SECRETS: undefined,
      }).has("razorpay"),
    ).toBe(false);
    const ok = buildProviderRegistry({
      ...base,
      RAZORPAY_KEY_ID: "rzp_test_AbCdEf123456",
      RAZORPAY_KEY_SECRET: "s",
      RAZORPAY_WEBHOOK_SECRETS: "a,b",
    });
    expect(ok.has("razorpay")).toBe(true);
    expect(() =>
      buildProviderRegistry({
        ...base,
        RAZORPAY_KEY_ID: "rzp_live_AbCdEf123456",
        RAZORPAY_KEY_SECRET: "s",
        RAZORPAY_WEBHOOK_SECRETS: "a",
      }),
    ).toThrow(/live/);
    expect(() =>
      buildProviderRegistry({
        ...base,
        NODE_ENV: "production",
        RAZORPAY_KEY_ID: "rzp_test_AbCdEf123456",
        RAZORPAY_KEY_SECRET: "s",
        RAZORPAY_WEBHOOK_SECRETS: "a",
      }),
    ).toThrow(/production/);
  });
});
