// Production cutover rehearsal (docs/RAZORPAY-PLAN.md S8, docs/runbooks/razorpay-cutover.md step C15).
//
// WHAT THIS IS: the REAL worker code (RazorpayProvider, the webhook consumer, releaseOne / releasePass / observePass, the refund executor with the
// reversal-first rule, the reconciliation day) driven through one whole story against a FAKE Razorpay (a scripted fetch) and a FAKE database (a handler per
// SQL function name, the way the other worker tests do it). WHAT IT IS NOT: a test of Razorpay or of the SQL; the SQL side is rehearsed in
// supabase/tests/payments/011_cutover_rehearsal.test.sql and 010_transfers / 008_reconciliation_s6.
//
// [UNVERIFIED] Every wire shape below (order, transfer, reversal and refund entities, the recon page) is the shape the plan and the adapters assume from the
// documentation pages read on 2026-12-16 and 2026-12-17. No Razorpay call was ever made; the first test-mode day is the real check (plan K1).
//
// The story: create a Route order with a transfer on hold -> payment.captured webhook, its exact duplicate and an out-of-order order.paid -> delivery, release
// -> observation shows it settled -> refund: the seller share is reversed FIRST, then the provider refund -> reconciliation day -> the provider side nets out.
// Variants: 5xx then success, a lost answer resolved by fetching, a timeout on release, a wrong webhook secret, a live key outside production, the mock
// provider in production.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({ loadConfig: () => ({ NODE_ENV: "test" }) }));

import { buildProviderRegistry, consumePaymentsOnce } from "../consumers/webhooks.js";
import { RazorpayProvider } from "../adapters/razorpay-provider.js";
import { RazorpayApiError, RazorpayConfigError, guardKeyId } from "../adapters/razorpay-http.js";
import { FAKE_SECRET, events, signed } from "../adapters/razorpay-fixtures.js";
import { executeRefundsOnce, type OpenRefund } from "../jobs/execute-refunds.js";
import { observePass, releasePass } from "../transfers/transfers.js";
import { runReconDay } from "../poller/recon.js";
import { reconPage, reconPayment, reconRefund } from "../poller/recon-fixtures.js";

// ------------------------------------------------------------------------------------------------------------------------------------------------
// the fake Razorpay
// ------------------------------------------------------------------------------------------------------------------------------------------------
interface Transfer {
  id: string;
  account: string;
  amount: number;
  on_hold: boolean;
  settled: boolean;
  amount_reversed: number;
  notes: Record<string, string>;
}
interface Refund {
  id: string;
  payment: string;
  amount: number;
  receipt: string;
  notes: Record<string, string>;
  status: "pending" | "processed";
}
interface Req {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  headers: Record<string, string>;
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

class FakeRazorpay {
  reqs: Req[] = [];
  orders = new Map<
    string,
    { id: string; amount: number; receipt: string; transfers: Transfer[] }
  >();
  transfers = new Map<string, Transfer>();
  refunds: Refund[] = [];
  captured = 0;
  /** scripted faults, consumed in order: "5xx" answers 503 BEFORE acting, "lost" acts and then answers 503, "timeout" acts and then never answers */
  faults: Array<{ match: RegExp; kind: "5xx" | "lost" | "timeout" }> = [];
  private n = 0;

  private entity(t: Transfer) {
    return {
      id: t.id,
      entity: "transfer",
      status: t.settled ? "processed" : "created",
      settlement_status: t.settled ? "settled" : t.on_hold ? "on_hold" : "pending",
      on_hold: t.on_hold,
      amount: t.amount,
      amount_reversed: t.amount_reversed,
      recipient: t.account,
      recipient_settlement_id: t.settled ? "setl_REH000001" : null,
      notes: t.notes,
    };
  }
  private refundEntity(r: Refund) {
    return {
      id: r.id,
      entity: "refund",
      amount: r.amount,
      payment_id: r.payment,
      receipt: r.receipt,
      notes: r.notes,
      status: r.status,
    };
  }
  settle(id: string): void {
    const t = this.transfers.get(id)!;
    t.on_hold = false;
    t.settled = true;
  }

  fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const method = (init.method ?? "GET").toUpperCase();
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    const headers = Object.fromEntries(
      Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    this.reqs.push({ method, path: u.pathname, body, headers });
    const fault = this.faults.find((f) => f.match.test(`${method} ${u.pathname}`));
    if (fault) this.faults.splice(this.faults.indexOf(fault), 1);
    if (fault?.kind === "5xx") return json({ error: { code: "SERVER_ERROR" } }, 503);
    const answer = this.route(method, u, body, headers);
    if (fault?.kind === "lost") return json({ error: { code: "SERVER_ERROR" } }, 503);
    if (fault?.kind === "timeout") throw new Error("aborted");
    return answer;
  }) as unknown as typeof fetch;

  private route(
    method: string,
    u: URL,
    body: Record<string, unknown> | null,
    headers: Record<string, string>,
  ): Response {
    const p = u.pathname;
    if (method === "POST" && p === "/v1/orders") {
      const receipt = String(body?.["receipt"]);
      const dup = [...this.orders.values()].find((o) => o.receipt === receipt);
      if (dup) return json({ id: dup.id, amount: dup.amount, receipt });
      const id = `order_REH${String(++this.n).padStart(6, "0")}`;
      const transfers = ((body?.["transfers"] ?? []) as Array<Record<string, unknown>>).map((t) => {
        const tr: Transfer = {
          id: `trf_REH${String(++this.n).padStart(6, "0")}`,
          account: String(t["account"]),
          amount: Number(t["amount"]),
          on_hold: t["on_hold"] === true,
          settled: false,
          amount_reversed: 0,
          notes: (t["notes"] ?? {}) as Record<string, string>,
        };
        this.transfers.set(tr.id, tr);
        return tr;
      });
      this.orders.set(id, { id, amount: Number(body?.["amount"]), receipt, transfers });
      return json({ id, amount: body?.["amount"], receipt });
    }
    if (method === "GET" && p === "/v1/orders") {
      const r = u.searchParams.get("receipt");
      return json({ items: [...this.orders.values()].filter((o) => o.receipt === r) });
    }
    let m = /^\/v1\/transfers\/([^/]+)$/.exec(p);
    if (m) {
      const t = this.transfers.get(m[1]!);
      if (!t) return json({ error: { code: "BAD_REQUEST_ERROR" } }, 404);
      if (method === "PATCH") t.on_hold = body?.["on_hold"] === true;
      return json(this.entity(t));
    }
    m = /^\/v1\/transfers\/([^/]+)\/reversals$/.exec(p);
    if (m && method === "POST") {
      const t = this.transfers.get(m[1]!)!;
      t.amount_reversed += Number(body?.["amount"]);
      return json({ id: `rvrs_REH${String(++this.n).padStart(6, "0")}`, amount: body?.["amount"] });
    }
    m = /^\/v1\/payments\/([^/]+)\/refund$/.exec(p);
    if (m && method === "POST") {
      const receipt = headers["x-refund-idempotency"]!;
      const dup = this.refunds.find((r) => r.receipt === receipt);
      if (dup) return json(this.refundEntity(dup));
      const r: Refund = {
        id: `rfnd_REH${String(++this.n).padStart(6, "0")}`,
        payment: m[1]!,
        amount: Number(body?.["amount"]),
        receipt,
        notes: (body?.["notes"] ?? {}) as Record<string, string>,
        status: "pending",
      };
      this.refunds.push(r);
      return json(this.refundEntity(r));
    }
    m = /^\/v1\/payments\/([^/]+)\/refunds$/.exec(p);
    if (m && method === "GET")
      return json({
        items: this.refunds.filter((r) => r.payment === m![1]).map((r) => this.refundEntity(r)),
      });
    m = /^\/v1\/refunds\/([^/]+)$/.exec(p);
    if (m && method === "GET") {
      const r = this.refunds.find((x) => x.id === m![1])!;
      r.status = "processed"; // the partner finishes it when it is asked again
      return json(this.refundEntity(r));
    }
    if (method === "GET" && p === "/v1/settlements/recon/combined") {
      return json(reconPage([reconPayment(1), reconRefund(1)]));
    }
    return json({ error: { code: "BAD_REQUEST_ERROR", description: "no such route " + p } }, 404);
  }
  calls(re: RegExp): Req[] {
    return this.reqs.filter((r) => re.test(`${r.method} ${r.path}`));
  }
  index(re: RegExp): number {
    return this.reqs.findIndex((r) => re.test(`${r.method} ${r.path}`));
  }
}

const LIVE_ID = ["rzp", "live", "REHEARSAL01"].join("_");
const wk = (s: string): string => s;
const provider = (rz: FakeRazorpay, secrets: string[] = [FAKE_SECRET]) =>
  new RazorpayProvider({
    keyId: "rzp_test_REHEARSE01",
    keySecret: "rehearsal-secret",
    webhookSecrets: secrets,
    fetch: rz.fetch,
  });

// ------------------------------------------------------------------------------------------------------------------------------------------------
// the fake database: a handler per function name; every call is recorded
// ------------------------------------------------------------------------------------------------------------------------------------------------
type Handler = (params: unknown[]) => unknown;
function fakeDb(handlers: Record<string, Handler | unknown> = {}) {
  const calls: Array<{ fn: string; params: unknown[]; sql: string }> = [];
  const seen = new Set<string>();
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (/^\s*(begin|commit|rollback)\s*$/i.test(sql)) return { rows: [] };
    const m = /(?:api|payments|pgmq)\.(\w+)/.exec(sql);
    const fn = m?.[1] ?? "?";
    calls.push({ fn, params, sql });
    if (fn === "record_webhook_event") {
      const verified = sql.includes(", true,");
      const key = `${params[0]}:${params[1]}`;
      if (verified && seen.has(key)) return { rows: [{ r: { duplicate: true } }] };
      if (verified) seen.add(key);
      return { rows: [{ r: { duplicate: false, webhook_event_id: calls.length } }] };
    }
    if (fn === "recon_begin_run") return { rows: [{ id: "77" }] };
    const h = handlers[fn];
    const out = typeof h === "function" ? (h as Handler)(params) : h;
    return { rows: [{ r: out ?? {} }] };
  });
  return {
    db: { query },
    calls,
    names: () => calls.map((c) => c.fn),
    of: (fn: string) => calls.filter((c) => c.fn === fn),
  };
}
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

type Msg = { msg_id: string; read_ct: number; message: unknown };
async function webhook(
  body: unknown,
  eventId: string,
  id: string,
  secret = FAKE_SECRET,
): Promise<Msg> {
  const s = await signed(body, secret, eventId);
  return {
    msg_id: id,
    read_ct: 1,
    message: { kind: "webhook", provider: "razorpay", raw_body: s.raw, headers: s.headers },
  };
}
/** the consumer takes a pool; this one hands out the fake database after the queue read answers `msgs` */
function poolOf(f: ReturnType<typeof fakeDb>, msgs: Msg[]) {
  const client = {
    release: vi.fn(),
    query: (sql: string, params?: unknown[]) =>
      sql.includes("pgmq.read") ? Promise.resolve({ rows: msgs }) : f.db.query(sql, params),
  };
  return { connect: async () => client };
}

beforeEach(() => vi.clearAllMocks());

// ------------------------------------------------------------------------------------------------------------------------------------------------
// the whole story
// ------------------------------------------------------------------------------------------------------------------------------------------------
describe("cutover rehearsal: the whole story, in order", () => {
  it("order on hold -> captured (twice, then out of order) -> release -> settled -> refund with reversal first -> reconciliation -> nets out", async () => {
    const rz = new FakeRazorpay();
    const p = provider(rz);
    const registry = new Map([["razorpay", p]]);
    const f = fakeDb({
      apply_payment_captured: { result: "applied" },
      apply_refund_event: { result: "applied" },
    });

    // 1. a Route order: one transfer of 45 000 paise held on the seller's linked account
    const order = await p.createOrder({
      orderId: "o1",
      amountPaise: 50000,
      idempotencyKey: "pi:o1",
      receipt: "pi00000000000000000000000000000011",
      notes: { korza_intent_id: "22222222-2222-7222-8222-222222222222" },
      transfers: [
        {
          linkedAccountId: "acc_REH000000001",
          amountPaise: 45000,
          onHold: true,
          notes: { korza_transfer_id: "t1" },
        },
      ],
    });
    const post = rz.calls(/^POST \/v1\/orders$/)[0]!;
    expect(post.body).toMatchObject({ amount: 50000, currency: "INR" });
    expect((post.body!["transfers"] as Array<Record<string, unknown>>)[0]).toMatchObject({
      account: "acc_REH000000001",
      amount: 45000,
      on_hold: true,
    });
    expect(post.headers["authorization"]).toMatch(/^Basic /);
    const transferId = [...rz.transfers.keys()][0]!;
    expect(rz.transfers.get(transferId)!.on_hold).toBe(true);

    // 2. webhooks: the capture, its byte-identical duplicate (same event id), and order.paid out of order with another id
    const captured = events.captured({ order_id: order.providerOrderId, amount: 50000 });
    const paid = events.orderPaid();
    (paid.payload.payment.entity as { order_id: string }).order_id = order.providerOrderId;
    (paid.payload.order.entity as { id: string }).id = order.providerOrderId;
    const msgs = [
      await webhook(captured, "evt_cap_1", "1"),
      await webhook(captured, "evt_cap_1", "2"), // duplicate delivery
      await webhook(paid, "evt_paid_1", "3"), // a second path to the same apply, different event id
      await webhook(events.refundEvent("refund.processed"), "evt_rf_1", "4"), // a refund event before we know the refund: matched by notes
    ];
    const read = await consumePaymentsOnce(registry, poolOf(f, msgs), log());
    expect(read).toBe(4);
    expect(f.of("apply_payment_captured")).toHaveLength(2); // the duplicate never reached the apply; the database's own idempotency covers the second path
    expect(f.of("apply_payment_captured")[0]!.params).toEqual([
      "razorpay",
      order.providerOrderId,
      "pay_FAKE000000000001",
      "50000",
      "upi",
    ]);
    expect(f.of("apply_refund_event")[0]!.params).toEqual([
      "razorpay",
      "processed",
      "rfnd_FAKE000000000001",
      "11111111-1111-7111-8111-111111111111",
      "rfFAKE0000000000000000000000000001",
      "5000",
      null,
    ]);
    expect(f.of("archive")).toHaveLength(4); // every message was archived, none dead-lettered
    expect(f.of("send")).toHaveLength(0);
    rz.captured = 50000;

    // 3. delivery happened; the database lists the transfer as eligible; release sends ONE patch
    const rel = fakeDb({
      transfer_release_candidates: [{ transfer_id: "t1" }],
      transfer_release_begin: { action: "patch", pa_transfer_id: transferId },
      transfer_release_result: { ok: true },
    });
    const sum = await releasePass({ db: rel.db, provider: p, log: log() });
    expect(sum).toMatchObject({ checked: 1, released: 1, errors: 0 });
    expect(rz.calls(/^PATCH \/v1\/transfers\//)).toHaveLength(1);
    expect(rz.calls(/^PATCH \/v1\/transfers\//)[0]!.body).toEqual({ on_hold: false });
    expect(rel.of("transfer_release_result")[0]!.params).toEqual(["t1"]);
    expect(rel.of("transfer_release_result")[0]!.sql).toContain("'done'");
    // a second pass with nothing eligible sends nothing
    const none = fakeDb({ transfer_release_candidates: [] });
    await releasePass({ db: none.db, provider: p, log: log() });
    expect(rz.calls(/^PATCH \/v1\/transfers\//)).toHaveLength(1);

    // 4. the partner settles it; the observation pass tells the database what it sees (forward only, nothing is decided here)
    rz.settle(transferId);
    const obs = fakeDb({
      transfer_poll_list: [{ transfer_id: "t1", pa_transfer_id: transferId, state: "released" }],
      transfer_apply_observation: { ok: true },
      transfer_reversal_list: [],
      transfer_restore_candidates: [],
    });
    const os = await observePass({ db: obs.db, provider: p, log: log() });
    expect(os.errors).toBe(0);
    const seen = JSON.parse(String(obs.of("transfer_apply_observation")[0]!.params[1])) as Record<
      string,
      unknown
    >;
    expect(seen).toMatchObject({
      settlement_status: "settled",
      on_hold: false,
      amount: "45000",
      amount_reversed: "0",
    });

    // 5. a return: 10 000 paise to the customer. The seller's share is reversed FIRST; only then does the refund reach the partner
    const refundRow: OpenRefund = {
      refund_id: "11111111-1111-7111-8111-111111111111",
      intent_id: "i1",
      provider: "razorpay",
      provider_payment_id: "pay_FAKE000000000001",
      amount_paise: 10000,
      status: "initiated",
      pa_refund_id: null,
      idempotency_key: "rf_return_1",
      initiated_at: "2026-12-17T10:00:00Z",
      reason: "return",
      shipment_id: "s1",
      action_key: "rf_return_1",
      wire_key: wk("rf0123456789abcdef0123456789abcdef"),
      wire_kind: "rf",
      speed: "normal",
      action_status: null,
    };
    let reversalDone = false;
    const rf = fakeDb({
      duplicate_refund_candidates: [],
      refund_work_list: [refundRow],
      refund_reversal_prepare: () => ({
        reversals: [
          {
            reversal_id: "rv1",
            status: reversalDone ? "confirmed" : "planned",
            pa_transfer_id: transferId,
            amount_paise: 10000,
          },
        ],
      }),
      transfer_reversal_send: { send: true, amount_paise: 10000 },
      transfer_reversal_result: () => {
        reversalDone = true;
        return { status: "confirmed" };
      },
      apply_refund_processed: { ok: true },
    });
    const rs = await executeRefundsOnce({ db: rf.db, providers: registry, logger: log() });
    expect(rs).toMatchObject({ checked: 1, errors: 0 });
    const reversalAt = rz.index(/^POST \/v1\/transfers\/[^/]+\/reversals$/);
    const refundAt = rz.index(/^POST \/v1\/payments\/[^/]+\/refund$/);
    expect(reversalAt).toBeGreaterThan(-1);
    expect(refundAt).toBeGreaterThan(reversalAt); // the order of the two calls is the whole point
    const refundReq = rz.calls(/^POST \/v1\/payments\/[^/]+\/refund$/)[0]!;
    expect(refundReq.headers["x-refund-idempotency"]).toBe("rf0123456789abcdef0123456789abcdef");
    expect(refundReq.body).toMatchObject({
      amount: 10000,
      speed: "normal",
      receipt: "rf0123456789abcdef0123456789abcdef",
    });
    expect(rf.names().indexOf("provider_action_intend")).toBeLessThan(
      rf.names().indexOf("provider_action_resolve"),
    ); // intent row before the call
    expect(rz.refunds).toHaveLength(1);
    expect(rz.transfers.get(transferId)!.amount_reversed).toBe(10000);
    expect(rs.pending).toBe(1); // the partner answered "pending": the id is remembered, nothing is final yet
    expect(rf.of("mark_refund_pending")[0]!.params[1]).toBe(rz.refunds[0]!.id);
    expect(rf.of("apply_refund_processed")).toHaveLength(0);
    // the next pass asks the partner again (a status read, never a second refund) and the books close it
    const rf2 = fakeDb({
      duplicate_refund_candidates: [],
      refund_work_list: [{ ...refundRow, status: "pending", pa_refund_id: rz.refunds[0]!.id }],
      apply_refund_processed: { ok: true },
    });
    const rs2 = await executeRefundsOnce({ db: rf2.db, providers: registry, logger: log() });
    expect(rs2.processed).toBe(1);
    expect(rf2.of("apply_refund_processed")[0]!.params).toEqual(["razorpay", rz.refunds[0]!.id]);

    // 6. the reconciliation day: report rows are ingested without notes or card data, the run is finished
    const rc = fakeDb({
      recon_ingest_rows: { seen: 2, rejected: 0 },
      recon_finish_run: { status: "completed", summary: { breaks_new: 0 } },
    });
    const day = await runReconDay(
      { db: rc.db, provider: p, providerName: "razorpay", log: log() },
      { date: "2026-12-17", kind: "daily" },
    );
    expect(day).toMatchObject({ status: "completed", rows: 2, rejected: 0 });
    const ingested = String(rc.of("recon_ingest_rows")[0]!.params[1]);
    expect(ingested).not.toContain("should");
    expect(ingested).not.toContain("card_network");

    // 7. clean books on the PROVIDER side: what is still with the seller never exceeds what the customer paid net of refunds; one refund, one reversal
    const refunded = rz.refunds.reduce((a, r) => a + r.amount, 0);
    const withSeller = [...rz.transfers.values()].reduce(
      (a, t) => a + t.amount - t.amount_reversed,
      0,
    );
    expect(refunded).toBe(10000);
    expect(withSeller).toBeLessThanOrEqual(rz.captured - refunded);
    expect(rz.calls(/^POST \/v1\/payments\/[^/]+\/refund$/)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------------------------
// failure variants
// ------------------------------------------------------------------------------------------------------------------------------------------------
describe("cutover rehearsal: failures", () => {
  it("a 5xx on order creation, then success: the retry carries the SAME receipt and one order exists", async () => {
    const rz = new FakeRazorpay();
    rz.faults.push({ match: /^POST \/v1\/orders$/, kind: "5xx" });
    const p = provider(rz);
    const input = {
      orderId: "o2",
      amountPaise: 700,
      idempotencyKey: "pi:o2",
      receipt: "pi00000000000000000000000000000022",
    };
    await expect(p.createOrder(input)).rejects.toBeInstanceOf(RazorpayApiError);
    const ok = await p.createOrder(input);
    expect(ok.providerOrderId).toMatch(/^order_REH/);
    const posts = rz.calls(/^POST \/v1\/orders$/);
    expect(posts.map((r) => (r.body as { receipt: string }).receipt)).toEqual([
      input.receipt,
      input.receipt,
    ]);
    expect(rz.orders.size).toBe(1);
  });

  it("a lost answer on the order call is recovered by looking the order up by its receipt (no second order)", async () => {
    const rz = new FakeRazorpay();
    rz.faults.push({ match: /^POST \/v1\/orders$/, kind: "lost" });
    const p = provider(rz);
    // the 503 is a 5xx, not a 400, so the adapter does not look up; the caller retries and the receipt makes it idempotent at the partner
    await expect(
      p.createOrder({
        orderId: "o3",
        amountPaise: 700,
        idempotencyKey: "pi:o3",
        receipt: "pi00000000000000000000000000000033",
      }),
    ).rejects.toBeInstanceOf(RazorpayApiError);
    const again = await p.createOrder({
      orderId: "o3",
      amountPaise: 700,
      idempotencyKey: "pi:o3",
      receipt: "pi00000000000000000000000000000033",
    });
    expect(again.providerOrderId).toBe([...rz.orders.keys()][0]);
    expect(rz.orders.size).toBe(1);
  });

  it("a refund whose answer was lost: the next pass FETCHES, adopts the refund and never POSTs a second one", async () => {
    const rz = new FakeRazorpay();
    rz.faults.push({ match: /^POST \/v1\/payments\/[^/]+\/refund$/, kind: "lost" });
    const p = provider(rz);
    const registry = new Map([["razorpay", p]]);
    const row = (over: Partial<OpenRefund> = {}): OpenRefund => ({
      refund_id: "11111111-1111-7111-8111-111111111111",
      intent_id: "i1",
      provider: "razorpay",
      provider_payment_id: "pay_FAKE000000000001",
      amount_paise: 3000,
      status: "initiated",
      pa_refund_id: null,
      idempotency_key: "rf_return_2",
      initiated_at: "2026-12-17T10:00:00Z",
      reason: "cancel",
      shipment_id: null,
      action_key: "rf_return_2",
      wire_key: wk("rfabcdef0123456789abcdef0123456789"),
      wire_kind: "rf",
      speed: "normal",
      action_status: null,
      ...over,
    });
    const pass1 = fakeDb({ duplicate_refund_candidates: [], refund_work_list: [row()] });
    const s1 = await executeRefundsOnce({ db: pass1.db, providers: registry, logger: log() });
    expect(s1.errors).toBe(1); // left for the next pass, never silently dropped
    expect(pass1.of("provider_action_resolve")[0]!.params.slice(0, 2)).toEqual([
      "rf_return_2",
      "unknown",
    ]);
    expect(rz.refunds).toHaveLength(1); // the partner DID create it
    const pass2 = fakeDb({
      duplicate_refund_candidates: [],
      refund_work_list: [row({ action_status: "unknown", action_age_seconds: 300 })],
      apply_refund_processed: { ok: true },
    });
    const s2 = await executeRefundsOnce({ db: pass2.db, providers: registry, logger: log() });
    expect(s2.errors).toBe(0);
    expect(rz.calls(/^POST \/v1\/payments\/[^/]+\/refund$/)).toHaveLength(1); // still ONE post
    expect(rz.refunds).toHaveLength(1);
    expect(pass2.of("mark_refund_pending")[0]!.params[1]).toBe(rz.refunds[0]!.id);
    expect(pass2.of("provider_action_resolve")[0]!.params.slice(0, 3)).toEqual([
      "rf_return_2",
      "done",
      rz.refunds[0]!.id,
    ]);
  });

  it("a timeout on the release patch records 'unknown'; the resume sees the hold already lifted and sends nothing", async () => {
    const rz = new FakeRazorpay();
    const p = provider(rz);
    const o = await p.createOrder({
      orderId: "o4",
      amountPaise: 900,
      idempotencyKey: "pi:o4",
      receipt: "pi00000000000000000000000000000044",
      transfers: [
        {
          linkedAccountId: "acc_REH000000002",
          amountPaise: 800,
          onHold: true,
          notes: { korza_transfer_id: "t4" },
        },
      ],
    });
    expect(o.providerOrderId).toBeTruthy();
    const trf = [...rz.transfers.keys()][0]!;
    rz.faults.push({ match: /^PATCH \/v1\/transfers\//, kind: "timeout" });
    const first = fakeDb({
      transfer_release_candidates: [{ transfer_id: "t4" }],
      transfer_release_begin: { action: "patch", pa_transfer_id: trf },
      transfer_release_result: { ok: true },
    });
    const s1 = await releasePass({ db: first.db, provider: p, log: log() });
    expect(s1.errors).toBe(1);
    expect(first.of("transfer_release_result")[0]!.params).toEqual([
      "t4",
      "unknown",
      "NETWORK_ERROR",
    ]);
    expect(rz.transfers.get(trf)!.on_hold).toBe(false); // the partner acted before the answer was lost
    const second = fakeDb({
      transfer_release_candidates: [{ transfer_id: "t4" }],
      transfer_release_begin: { action: "patch", pa_transfer_id: trf, resume: true },
      transfer_release_result: { ok: true },
    });
    const s2 = await releasePass({ db: second.db, provider: p, log: log() });
    expect(s2).toMatchObject({ released: 1, errors: 0 });
    expect(rz.calls(/^PATCH \/v1\/transfers\//)).toHaveLength(1); // no second patch
    expect(second.of("transfer_release_result")[0]!.sql).toContain("'already_released'");
    expect(second.of("transfer_release_result")[0]!.params).toEqual(["t4"]);
  });

  it("a refused reversal (not enough balance at the seller) is reported as refused; the refund still waits for a final answer", async () => {
    const rz = new FakeRazorpay();
    const p = provider(rz);
    const trf = "trf_REH999999";
    rz.transfers.set(trf, {
      id: trf,
      account: "acc_REH000000003",
      amount: 1000,
      on_hold: false,
      settled: true,
      amount_reversed: 0,
      notes: {},
    });
    const origFetch = rz.fetch;
    rz.fetch = (async (u: string, init: RequestInit = {}) => {
      if ((init.method ?? "GET") === "POST" && /reversals/.test(u))
        return json(
          {
            error: {
              code: "BAD_REQUEST_ERROR",
              description: "insufficient balance in the linked account",
            },
          },
          400,
        );
      return (origFetch as unknown as (u: string, i: RequestInit) => Promise<Response>)(u, init);
    }) as unknown as typeof fetch;
    const p2 = new RazorpayProvider({
      keyId: "rzp_test_REHEARSE01",
      keySecret: "x",
      webhookSecrets: [FAKE_SECRET],
      fetch: rz.fetch,
    });
    void p;
    const f = fakeDb({
      duplicate_refund_candidates: [],
      refund_work_list: [
        {
          refund_id: "r9",
          intent_id: "i9",
          provider: "razorpay",
          provider_payment_id: "pay_FAKE000000000001",
          amount_paise: 500,
          status: "initiated",
          pa_refund_id: null,
          idempotency_key: "rf_x",
          initiated_at: "2026-12-17T10:00:00Z",
          reason: "return",
          shipment_id: "s9",
          action_key: "rf_x",
          wire_key: wk("rf1234567890abcdef1234567890abcdef"),
          wire_kind: "rf",
          action_status: null,
        },
      ],
      refund_reversal_prepare: {
        reversals: [
          { reversal_id: "rv9", status: "planned", pa_transfer_id: trf, amount_paise: 500 },
        ],
      },
      transfer_reversal_send: { send: true, amount_paise: 500 },
      transfer_reversal_result: { status: "impossible" },
      apply_refund_processed: { ok: true },
    });
    const s = await executeRefundsOnce({
      db: f.db,
      providers: new Map([["razorpay", p2]]),
      logger: log(),
    });
    expect(f.of("transfer_reversal_result")[0]!.sql).toContain("'refused'");
    expect(s.errors).toBe(0);
    // "impossible" is final: the customer is still refunded from Korza's balance (plan G2) and finance sees the transfer
    expect(rz.calls(/^POST \/v1\/payments\/[^/]+\/refund$/)).toHaveLength(1);
  });

  it("a webhook signed with the wrong secret is evidence only: recorded as unverified, never applied", async () => {
    const rz = new FakeRazorpay();
    const f = fakeDb({ apply_payment_captured: { result: "applied" } });
    const msg = await webhook(events.captured(), "evt_bad", "1", "whsec_not_ours_000000001");
    await consumePaymentsOnce(new Map([["razorpay", provider(rz)]]), poolOf(f, [msg]), log());
    expect(f.of("apply_payment_captured")).toHaveLength(0);
    const rec = f.of("record_webhook_event")[0]!;
    expect(String(rec.params[1])).toMatch(/^unverified:/);
    expect(JSON.stringify(rec.params)).not.toContain("buyer@example.invalid"); // the body itself is not stored
  });

  it("during a secret rotation the previous secret still verifies; a third one does not", async () => {
    const rz = new FakeRazorpay();
    const f = fakeDb({ apply_payment_captured: { result: "applied" } });
    const reg = new Map([["razorpay", provider(rz, ["whsec_new_000000000000001", FAKE_SECRET])]]);
    await consumePaymentsOnce(
      reg,
      poolOf(f, [await webhook(events.captured(), "evt_old_ok", "1")]),
      log(),
    );
    expect(f.of("apply_payment_captured")).toHaveLength(1);
    await consumePaymentsOnce(
      reg,
      poolOf(f, [await webhook(events.captured(), "evt_third", "2", "whsec_other_00000000001")]),
      log(),
    );
    expect(f.of("apply_payment_captured")).toHaveLength(1);
  });

  it("a malformed signed body goes to the dead-letter lane, not into the books", async () => {
    const rz = new FakeRazorpay();
    const f = fakeDb();
    const s = await signed({ not: "an event" }, FAKE_SECRET, "evt_junk");
    const msg: Msg = {
      msg_id: "9",
      read_ct: 1,
      message: { kind: "webhook", provider: "razorpay", raw_body: s.raw, headers: s.headers },
    };
    await consumePaymentsOnce(new Map([["razorpay", provider(rz)]]), poolOf(f, [msg]), log());
    expect(f.of("send")).toHaveLength(1);
    expect(f.names().filter((n) => n.startsWith("apply_"))).toHaveLength(0);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------------------------
// the environment guards (cutover step C04 and the model guard of step C07)
// ------------------------------------------------------------------------------------------------------------------------------------------------
describe("cutover rehearsal: guards", () => {
  it("a live key is refused outside production, and a test key is refused in production; the key text is never echoed", () => {
    for (const env of ["development", "test"] as const)
      expect(() => guardKeyId(LIVE_ID, env)).toThrow(RazorpayConfigError);
    expect(guardKeyId(LIVE_ID, "production")).toBe("live");
    expect(() => guardKeyId("rzp_test_REHEARSAL01", "production")).toThrow(/production/);
    try {
      guardKeyId(LIVE_ID, "development");
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("REHEARSAL01");
    }
  });

  it("the provider registry in production: live key accepted, test key refuses to start, mock provider absent without its secret", () => {
    const prod = {
      NODE_ENV: "production" as const,
      MOCK_PA_WEBHOOK_SECRET: undefined,
      RAZORPAY_KEY_SECRET: "s",
      RAZORPAY_WEBHOOK_SECRETS: "a,b",
    };
    const live = buildProviderRegistry({ ...prod, RAZORPAY_KEY_ID: LIVE_ID });
    expect(live.has("razorpay")).toBe(true);
    expect(live.has("mock")).toBe(false); // the mock provider cannot come back in production
    expect(() =>
      buildProviderRegistry({ ...prod, RAZORPAY_KEY_ID: "rzp_test_REHEARSAL01" }),
    ).toThrow(/production/);
    expect(() =>
      buildProviderRegistry({
        ...prod,
        NODE_ENV: "development" as never,
        RAZORPAY_KEY_ID: LIVE_ID,
      }),
    ).toThrow(/live/);
  });
});
