// RAZORPAY-PLAN S2 / 05 s37: the replay and duplicate set against razorpay events, as seen by the consumer. The database decides the
// result (pgTAP payments/007 proves captured, failed, late, mismatch, duplicate on a razorpay intent); here the question is what the
// consumer does with each result and that the match key is the PAYMENT's order_id (never the payment notes).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({ loadConfig: () => ({ NODE_ENV: "test" }) }));

import { consumePaymentsOnce, type ProviderRegistry } from "./webhooks.js";
import { RazorpayProvider } from "../adapters/razorpay-provider.js";
import { FAKE_SECRET, events, signed } from "../adapters/razorpay-fixtures.js";

const providers: ProviderRegistry = new Map([
  [
    "razorpay",
    new RazorpayProvider({
      keyId: "rzp_test_AAAAAA",
      keySecret: "s",
      webhookSecrets: [FAKE_SECRET],
    }),
  ],
]);
type Msg = { msg_id: string; read_ct: number; message: unknown };

function fake(msgs: Msg[], results: Record<string, string | Error> = {}) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  const seen = new Set<string>();
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("payments.record_webhook_event")) {
        const k = `${params?.[0]}:${params?.[1]}`;
        if (sql.includes(", true,") && seen.has(k)) return { rows: [{ r: { duplicate: true } }] };
        if (sql.includes(", true,")) seen.add(k);
        return { rows: [{ r: { duplicate: false, webhook_event_id: 9 } }] };
      }
      for (const [name, res] of Object.entries(results)) {
        if (sql.includes(name)) {
          if (res instanceof Error) throw res;
          return { rows: [{ r: { result: res } }] };
        }
      }
      if (sql.includes("api.apply_")) return { rows: [{ r: { result: "captured" } }] };
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const msg = async (body: unknown, eventId: string, id: string): Promise<Msg> => {
  const s = await signed(body, FAKE_SECRET, eventId);
  return {
    msg_id: id,
    read_ct: 1,
    message: { kind: "webhook", provider: "razorpay", raw_body: s.raw, headers: s.headers },
  };
};
const applyCalls = (c: Array<[string, unknown[] | undefined]>) =>
  c.filter(([s]) => s.includes("api.apply_"));

describe("razorpay S2: results and matching", () => {
  beforeEach(() => vi.clearAllMocks());

  it("matches by the PAYMENT's order_id and ignores payment notes that name some other intent", async () => {
    const body = events.captured({
      order_id: "order_REAL",
      notes: { korza_intent_id: "someone-elses-intent" },
    });
    const f = fake([await msg(body, "evt_n1", "1")]);
    await consumePaymentsOnce(providers, f.pool, log());
    const args = applyCalls(f.calls)[0]![1]!;
    expect(args[0]).toBe("razorpay");
    expect(args[1]).toBe("order_REAL");
    expect(JSON.stringify(args)).not.toContain("someone-elses-intent");
  });

  it.each([["amount_mismatch"], ["duplicate_capture"], ["cancelled_late_capture"]])(
    "a %s result is logged for finance and the message is archived (never retried into a second effect)",
    async (result) => {
      const f = fake([await msg(events.captured(), "evt_r1", "1")], {
        apply_payment_captured: result,
      });
      const l = log();
      await consumePaymentsOnce(providers, f.pool, l);
      expect(l.warn).toHaveBeenCalled();
      expect(f.calls.filter(([s]) => s.includes("pgmq.archive"))).toHaveLength(1);
      expect(l.error).not.toHaveBeenCalled();
    },
  );

  it("two different payments on one order are two separate events; both reach the database, which settles the second as a duplicate", async () => {
    const f = fake([
      await msg(events.captured({ id: "pay_FIRST" }), "evt_p1", "1"),
      await msg(events.captured({ id: "pay_SECOND" }), "evt_p2", "2"),
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(applyCalls(f.calls).map(([, p]) => p![2])).toEqual(["pay_FIRST", "pay_SECOND"]);
  });

  it("payment.captured and order.paid for the same payment arrive under different event ids; both go to the idempotent apply", async () => {
    const orderPaid = {
      ...events.captured(),
      event: "order.paid",
      payload: {
        ...events.captured().payload,
        order: { entity: { id: "order_FAKE00000000001", amount: 50000, status: "paid" } },
      },
    };
    const f = fake([
      await msg(events.captured(), "evt_c", "1"),
      await msg(orderPaid, "evt_o", "2"),
    ]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(applyCalls(f.calls)).toHaveLength(2);
    expect(applyCalls(f.calls)[1]![1]![1]).toBe("order_FAKE00000000001");
  });

  it("a capture whose order is unknown (not_found) rolls back, so the dedupe key is not consumed and the message returns; after MAX_READS it is dead-lettered", async () => {
    const m = await msg(events.captured(), "evt_u", "1");
    m.read_ct = 6;
    const f = fake([m], { apply_payment_captured: new Error("not_found") });
    const l = log();
    await consumePaymentsOnce(providers, f.pool, l);
    expect(f.calls.some(([s]) => s === "rollback")).toBe(true);
    expect(f.calls.some(([s, p]) => s.includes("pgmq.send") && p?.[0] === "payments_dlq")).toBe(
      true,
    );
    expect(l.error).toHaveBeenCalled();
  });

  it("a replay of the same event id after success is archived without a second apply", async () => {
    const a = await msg(events.captured(), "evt_same", "1");
    const b = await msg(events.captured(), "evt_same", "2");
    const f = fake([a, b]);
    await consumePaymentsOnce(providers, f.pool, log());
    expect(applyCalls(f.calls)).toHaveLength(1);
  });
});

describe("razorpay S7: dispute events reach api.apply_dispute_event once, with the order id and the epoch times converted", () => {
  it("passes the parsed dispute to the database and logs a conflict as needing attention", async () => {
    const m = await msg(events.disputeEvent("payment.dispute.action_required"), "evt_d1", "d1");
    const f = fake([m], { "api.apply_dispute_event": "conflict" });
    const l = log();
    await consumePaymentsOnce(providers, f.pool as never, l as never);
    const calls = f.calls.filter(([s]) => s.includes("api.apply_dispute_event"));
    expect(calls).toHaveLength(1);
    const p = calls[0]![1] as unknown[];
    expect(p.slice(0, 6)).toEqual([
      "razorpay",
      "action_required",
      "disp_FAKE000000001",
      "pay_FAKE000000000001",
      "order_FAKE00000000001",
      "50000",
    ]);
    expect(p[9]).toBe(new Date(1590604200 * 1000).toISOString());
    expect(l.warn).toHaveBeenCalled();
  });

  it("a duplicate event id never reaches the database function", async () => {
    const a = await msg(events.disputeEvent("payment.dispute.lost"), "evt_d2", "d2a");
    const b = await msg(events.disputeEvent("payment.dispute.lost"), "evt_d2", "d2b");
    const f = fake([a, b]);
    await consumePaymentsOnce(providers, f.pool as never, log() as never);
    expect(f.calls.filter(([s]) => s.includes("api.apply_dispute_event"))).toHaveLength(1);
  });
});
