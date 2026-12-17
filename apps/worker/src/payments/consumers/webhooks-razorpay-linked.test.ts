// RAZORPAY-PLAN S4: what the payments consumer does with a linked-account event. The database decides the result (pgTAP payments/009).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({ loadConfig: () => ({ NODE_ENV: "test" }) }));

import { consumePaymentsOnce, type ProviderRegistry } from "./webhooks.js";
import { RazorpayProvider } from "../adapters/razorpay-provider.js";
import { FAKE_SECRET, signed } from "../adapters/razorpay-fixtures.js";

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
function fake(msgs: Msg[], result = "applied") {
  const calls: [string, unknown[] | undefined][] = [];
  const client = {
    release: vi.fn(),
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("pgmq.read")) return { rows: msgs };
      if (sql.includes("payments.record_webhook_event"))
        return { rows: [{ r: { duplicate: false, webhook_event_id: 9 } }] };
      if (sql.includes("linked_account_apply_event")) return { rows: [{ r: { result } }] };
      return { rows: [] };
    }),
  };
  return { pool: { connect: async () => client }, calls };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const body = (event: string) => ({
  event,
  created_at: 1_790_000_000,
  payload: {
    product: {
      entity: {
        id: "prd_FAKE0000000001",
        account_id: "acc_FAKE0000000001",
        requirements: [{ field_reference: "kyc.pan", reason_code: "document_missing" }],
      },
    },
  },
});
const msg = async (b: unknown, eventId: string): Promise<Msg> => {
  const s = await signed(b, FAKE_SECRET, eventId);
  return {
    msg_id: "1",
    read_ct: 1,
    message: { kind: "webhook", provider: "razorpay", raw_body: s.raw, headers: s.headers },
  };
};

describe("consumer: linked-account events", () => {
  beforeEach(() => vi.clearAllMocks());
  it("hands the state change to api.linked_account_apply_event with the event id as the dedupe key and marks the event processed", async () => {
    const f = fake([await msg(body("product.route.needs_clarification"), "evt_la1")]);
    await consumePaymentsOnce(providers, f.pool, log());
    const apply = f.calls.find(([s]) => s.includes("linked_account_apply_event"))!;
    expect(apply[1]!.slice(0, 5)).toEqual([
      "razorpay",
      "evt_la1",
      "product.route.needs_clarification",
      "acc_FAKE0000000001",
      "needs_clarification",
    ]);
    expect(JSON.parse(apply[1]![6] as string)).toEqual([
      { field: "kyc.pan", code: "document_missing" },
    ]);
    expect(f.calls.find(([s]) => s.includes("mark_webhook_event"))![1]![1]).toBe("processed");
    expect(f.calls.some(([s]) => s.includes("api.apply_payment"))).toBe(false);
  });
  it("sends no requirements for any other state, and warns for an unknown account", async () => {
    const f = fake([await msg(body("product.route.activated"), "evt_la2")], "unknown_account");
    const l = log();
    await consumePaymentsOnce(providers, f.pool, l);
    expect(f.calls.find(([s]) => s.includes("linked_account_apply_event"))![1]![6]).toBeNull();
    expect(l.warn).toHaveBeenCalled();
  });
});
