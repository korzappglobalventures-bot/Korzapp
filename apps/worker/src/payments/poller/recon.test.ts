import { describe, expect, it, vi } from "vitest";
import { RazorpayProvider, compactReconItem } from "../adapters/razorpay-provider.js";
import { RazorpayApiError } from "../adapters/razorpay-http.js";
import type { PaymentProvider } from "../adapters/provider.js";
import { reconPage, reconPayment, reconRefund } from "./recon-fixtures.js";
import { RECON_MAX_PAGES, reconPass, runErrorCode, runReconDay, verifyUnsettled } from "./recon.js";

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

function razorpay(f: (url: string) => Response | Promise<Response>) {
  const urls: string[] = [];
  const p = new RazorpayProvider({
    keyId: "rzp_test_AAAAAA",
    keySecret: "s",
    webhookSecrets: ["whsec_test_fake_secret_0001"],
    fetch: (async (u: string) => {
      urls.push(String(u));
      return f(String(u));
    }) as unknown as typeof fetch,
  });
  return { p, urls };
}

/** a database fake that answers the recon functions */
function db(
  opts: { due?: unknown[]; candidates?: unknown[]; beginError?: string; finish?: unknown } = {},
) {
  const calls: Array<[string, unknown[] | undefined]> = [];
  return {
    calls,
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      calls.push([sql, params]);
      if (sql.includes("recon_schedule_due")) return { rows: [{ r: opts.due ?? [] }] };
      if (sql.includes("recon_begin_run")) {
        if (opts.beginError) throw new Error(opts.beginError);
        return { rows: [{ id: "77" }] };
      }
      if (sql.includes("recon_ingest_rows")) return { rows: [{ r: { seen: 1, rejected: 0 } }] };
      if (sql.includes("recon_finish_run"))
        return { rows: [{ r: opts.finish ?? { status: "completed", summary: { breaks: 0 } } }] };
      if (sql.includes("recon_unsettled_candidates"))
        return { rows: [{ r: opts.candidates ?? [] }] };
      return { rows: [{ r: {} }] };
    }),
  };
}

describe("compactReconItem and fetchReconPage", () => {
  it("keeps only the documented scalar fields and drops notes, card data and undocumented keys", () => {
    const o = compactReconItem(reconPayment());
    expect(o).toMatchObject({
      type: "payment",
      entity_id: "pay_FAKE00000000001",
      amount: 50000,
      fee: 500,
      tax: 90,
    });
    expect(Object.keys(o)).not.toEqual(
      expect.arrayContaining(["notes", "card_network", "posted_at", "description"]),
    );
  });
  it("a non-object row becomes an empty object so the database can reject it", () => {
    expect(compactReconItem("x")).toEqual({});
    expect(compactReconItem(null)).toEqual({});
  });
  it("calls the combined recon path with year, month, day, count and skip, and nothing else", async () => {
    const { p, urls } = razorpay(() => json(reconPage([reconPayment(), reconRefund()])));
    const r = await p.fetchReconPage({ year: 2026, month: 12, day: 5, count: 1000, skip: 0 });
    expect(r.items).toHaveLength(2);
    const u = new URL(urls[0] as string);
    expect(u.pathname).toBe("/v1/settlements/recon/combined");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      year: "2026",
      month: "12",
      day: "5",
      count: "1000",
      skip: "0",
    });
  });
  it("refuses a bad request locally and a response without items", async () => {
    const { p, urls } = razorpay(() => json({ entity: "collection" }));
    await expect(
      p.fetchReconPage({ year: 2026, month: 13, day: 1, count: 10, skip: 0 }),
    ).rejects.toThrow();
    await expect(
      p.fetchReconPage({ year: 2026, month: 12, day: 1, count: 1001, skip: 0 }),
    ).rejects.toThrow();
    expect(urls).toHaveLength(0);
    await expect(
      p.fetchReconPage({ year: 2026, month: 12, day: 1, count: 10, skip: 0 }),
    ).rejects.toBeInstanceOf(RazorpayApiError);
  });
});

describe("runReconDay", () => {
  it("pages until a short page, forwards every row untouched, then finishes completed", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => reconPayment(i % 9));
    const { p, urls } = razorpay((u) =>
      new URL(u).searchParams.get("skip") === "0"
        ? json(reconPage(full))
        : json(reconPage([reconRefund()])),
    );
    const d = db();
    const out = await runReconDay(
      {
        db: d,
        provider: p,
        providerName: "razorpay",
        log: log(),
        sleep: async () => undefined,
        paceMs: 1,
      },
      { date: "2026-12-05", kind: "daily" },
    );
    expect(urls).toHaveLength(2);
    expect(out).toMatchObject({ runId: "77", pages: 2, rows: 1001, status: "completed" });
    expect(d.calls.filter(([s]) => s.includes("recon_ingest_rows"))).toHaveLength(2);
    expect(d.calls.at(-1)?.[0]).toContain("recon_finish_run");
  });
  it("an empty day is ingested as nothing and finished (the database turns zero rows into no_data)", async () => {
    const { p } = razorpay(() => json(reconPage([])));
    const d = db({ finish: { status: "no_data", summary: {} } });
    const out = await runReconDay(
      { db: d, provider: p, providerName: "razorpay", log: log() },
      { date: "2026-12-05", kind: "daily" },
    );
    expect(out?.status).toBe("no_data");
    expect(d.calls.some(([s]) => s.includes("recon_ingest_rows"))).toBe(false);
  });
  it("a provider failure closes the run as failed with a short code and rethrows", async () => {
    const { p } = razorpay(() => json({ error: { code: "SERVER_ERROR" } }, 503));
    const d = db();
    await expect(
      runReconDay(
        { db: d, provider: p, providerName: "razorpay", log: log() },
        { date: "2026-12-05", kind: "intraday" },
      ),
    ).rejects.toBeInstanceOf(RazorpayApiError);
    const fin = d.calls.find(([s]) => s.includes("recon_finish_run"));
    expect(fin?.[0]).toContain("'failed'");
    expect(fin?.[1]?.[1]).toBe("provider_5xx");
  });
  it("stops at the page cap instead of posting a partial day", async () => {
    const full = Array.from({ length: 1000 }, () => reconPayment());
    const { p, urls } = razorpay(() => json(reconPage(full)));
    const d = db();
    await expect(
      runReconDay(
        { db: d, provider: p, providerName: "razorpay", log: log() },
        { date: "2026-12-05", kind: "daily" },
      ),
    ).rejects.toThrow("too_many_pages");
    expect(urls).toHaveLength(RECON_MAX_PAGES);
    expect(d.calls.find(([s]) => s.includes("'failed'"))?.[1]?.[1]).toBe("error");
  });
  it("returns null without any Razorpay call when another worker holds the day", async () => {
    const { p, urls } = razorpay(() => json(reconPage([])));
    const d = db({ beginError: "run_in_progress" });
    expect(
      await runReconDay(
        { db: d, provider: p, providerName: "razorpay", log: log() },
        { date: "2026-12-05", kind: "daily" },
      ),
    ).toBeNull();
    expect(urls).toHaveLength(0);
  });
});

const cand = (n: number) => ({
  attempt_id: `00000000-0000-7000-8000-00000000000${n}`,
  provider_payment_id: `pay_${n}`,
  provider_order_id: `order_${n}`,
});
const stub = (fn: PaymentProvider["fetchPaymentStatus"]): PaymentProvider =>
  ({ fetchPaymentStatus: fn }) as unknown as PaymentProvider;

describe("verifyUnsettled", () => {
  it("reports captured only for the same payment id; everything else is not_captured", async () => {
    const d = db({ candidates: [cand(1), cand(2), cand(3)] });
    const provider = stub(async (o) =>
      o === "order_1"
        ? { status: "SUCCESS", providerPaymentId: "pay_1", amountPaise: 1, method: null }
        : o === "order_2"
          ? { status: "SUCCESS", providerPaymentId: "pay_OTHER", amountPaise: 1, method: null }
          : { status: "NOT_FOUND" },
    );
    const s = await verifyUnsettled({
      db: d,
      provider,
      providerName: "razorpay",
      log: log(),
      sleep: async () => undefined,
    });
    expect(s).toEqual({ checked: 3, captured: 1, notCaptured: 2, errors: 0 });
    const rep = d.calls
      .filter(([q]) => q.includes("recon_report_provider_check"))
      .map(([, p]) => p?.[2]);
    expect(rep).toEqual(["captured", "not_captured", "not_captured"]);
  });
  it("a non-retryable error reports nothing for that payment and continues; a retryable one stops and rethrows", async () => {
    const d = db({ candidates: [cand(1), cand(2), cand(3)] });
    let n = 0;
    const provider = stub(async () => {
      n += 1;
      if (n === 1) throw new RazorpayApiError(400, "BAD", null, null, null, null, null);
      if (n === 2) throw new RazorpayApiError(503, null, null, null, null, null, null);
      return { status: "NOT_FOUND" };
    });
    await expect(
      verifyUnsettled({ db: d, provider, providerName: "razorpay", log: log() }),
    ).rejects.toBeInstanceOf(RazorpayApiError);
    expect(n).toBe(2);
    expect(d.calls.some(([q]) => q.includes("recon_report_provider_check"))).toBe(false);
  });
});

describe("reconPass", () => {
  it("runs at most two due days, then the unsettled checks", async () => {
    const { p, urls } = razorpay(() => json(reconPage([])));
    const d = db({
      due: [
        { date: "2026-12-05", kind: "daily" },
        { date: "2026-12-06", kind: "daily" },
        { date: "2026-12-07", kind: "daily" },
      ],
    });
    const r = await reconPass({
      db: d,
      provider: p,
      providerName: "razorpay",
      log: log(),
      sleep: async () => undefined,
    });
    expect(r.runs).toBe(2);
    expect(urls).toHaveLength(2);
    expect(r.checks.checked).toBe(0);
  });
  it("makes no Razorpay call when nothing is due", async () => {
    const { p, urls } = razorpay(() => json(reconPage([])));
    const r = await reconPass({ db: db(), provider: p, providerName: "razorpay", log: log() });
    expect(r.runs).toBe(0);
    expect(urls).toHaveLength(0);
  });
});

describe("runErrorCode", () => {
  it("is always a short lower-case code", () => {
    for (const e of [
      new Error("x"),
      new RazorpayApiError(429, null, null, null, null, null, null),
      "s",
    ])
      expect(runErrorCode(e)).toMatch(/^[a-z0-9_]{1,64}$/);
  });
});
