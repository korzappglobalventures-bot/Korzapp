import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));
vi.mock("../../core/config.js", () => ({
  loadConfig: vi.fn(() => ({
    NODE_ENV: "test",
    NOTIFY_SANDBOX: false,
    NOTIFY_SANDBOX_FAIL: "none",
  })),
}));
import { dispatchOnce, processJob, sendWithTimeout, type ClaimedJob } from "./dispatcher.js";
import type { ProviderAdapter, SendInput } from "../adapters/provider.js";
import { SandboxProvider } from "../adapters/sandbox-provider.js";

const job = (over: Partial<ClaimedJob> = {}): ClaimedJob => ({
  id: "11",
  template_key: "order_packed",
  channel: "sms",
  locale: "en",
  recipient_kind: "user",
  vars: { order_no: "KZ-1", shop: "Asha" },
  attempt: 1,
  max_attempts: 5,
  provider: "sandbox",
  ...over,
});
const tpl = {
  version: 1,
  locale: "en",
  body: "Order {{order_no}} from {{shop}}",
  variables: ["order_no", "shop"],
  dlt_template_id: null,
  provider_template_id: null,
};
const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

/** A fake database that answers the four RPCs and records every call. */
function fakeDb(
  opts: { contact?: unknown; template?: unknown; claimed?: ClaimedJob[]; finish?: string } = {},
) {
  const calls: Array<{ sql: string; params: unknown[] | undefined }> = [];
  return {
    calls,
    db: {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        if (sql.includes("notify.job_contact"))
          return {
            rows: [
              { c: "contact" in opts ? opts.contact : { kind: "phone", value: "+919999900001" } },
            ],
          };
        if (sql.includes("notify.get_template"))
          return { rows: [{ t: "template" in opts ? opts.template : tpl }] };
        if (sql.includes("notify.claim_jobs")) return { rows: opts.claimed ?? [] };
        if (sql.includes("notify.job_finish")) return { rows: [{ r: opts.finish ?? "sent" }] };
        return { rows: [] };
      }),
    },
  };
}
const finishArgs = (calls: Array<{ sql: string; params: unknown[] | undefined }>) =>
  calls.find((c) => c.sql.includes("job_finish"))?.params as unknown[];
const sandbox = (fail?: "transient" | "permanent") =>
  new Map<string, ProviderAdapter>([
    ["sandbox", new SandboxProvider({ failMode: fail ?? "none", log: { info: vi.fn() } })],
  ]);

describe("processJob", () => {
  it("renders, sends through the sandbox and reports sent with a recipient hash and real=false", async () => {
    const { db, calls } = fakeDb();
    expect(await processJob(job(), { db, providers: sandbox(), log: log() })).toBe("sent");
    const a = finishArgs(calls);
    expect(a[2]).toBe("sent");
    expect(a[10]).toBe(false); // sandbox is never "real"
    expect(Buffer.isBuffer(a[8])).toBe(true);
    expect(JSON.stringify(a)).not.toContain("9999900001");
    // draft templates are allowed only because the adapter is not real
    expect(calls.find((c) => c.sql.includes("get_template"))?.params?.[3]).toBe(true);
  });
  it("reports a retryable failure for a transient provider error and a permanent one otherwise", async () => {
    const t = fakeDb();
    await processJob(job(), { db: t.db, providers: sandbox("transient"), log: log() });
    expect(finishArgs(t.calls).slice(2, 4)).toEqual(["failed", true]);
    const p = fakeDb();
    await processJob(job(), { db: p.db, providers: sandbox("permanent"), log: log() });
    expect(finishArgs(p.calls).slice(2, 4)).toEqual(["failed", false]);
  });
  it("reports no_contact when the contact is gone (erased person) and sends nothing", async () => {
    const { db, calls } = fakeDb({ contact: null });
    await processJob(job(), { db, providers: sandbox(), log: log() });
    expect(finishArgs(calls)[2]).toBe("no_contact");
  });
  it("reports template_missing, and a render error as a non-retryable failure", async () => {
    const a = fakeDb({ template: null });
    await processJob(job(), { db: a.db, providers: sandbox(), log: log() });
    expect(finishArgs(a.calls)[2]).toBe("template_missing");
    const b = fakeDb();
    await processJob(job({ vars: {} }), { db: b.db, providers: sandbox(), log: log() });
    expect(finishArgs(b.calls).slice(2, 4)).toEqual(["failed", false]);
    expect(finishArgs(b.calls)[6]).toBe("template_vars_missing");
  });
  it("fails non-retryably when the provider is not registered (for example the sandbox in production)", async () => {
    const { db, calls } = fakeDb();
    await processJob(job({ provider: "msg91" }), { db, providers: new Map(), log: log() });
    expect(finishArgs(calls).slice(2, 4)).toEqual(["failed", false]);
    expect(finishArgs(calls)[6]).toBe("provider_unavailable");
  });
  it("never writes the contact, the body or a code into the log", async () => {
    const l = log();
    const { db } = fakeDb();
    await processJob(job(), { db, providers: sandbox(), log: l });
    const out = JSON.stringify([l.info.mock.calls, l.warn.mock.calls, l.error.mock.calls]);
    expect(out).not.toContain("9999900001");
    expect(out).not.toContain("KZ-1");
  });
});

describe("sendWithTimeout", () => {
  const adapter = (send: ProviderAdapter["send"]): ProviderAdapter => ({
    name: "x",
    real: false,
    send,
  });
  const inp = {} as SendInput;
  it("turns a hang into a transient timeout", async () => {
    const r = await sendWithTimeout(
      adapter(() => new Promise(() => undefined)),
      inp,
      10,
    );
    expect(r).toEqual({ ok: false, retryable: true, code: "send_timeout" });
  });
  it("turns a throw into a transient failure", async () => {
    const r = await sendWithTimeout(
      adapter(async () => {
        throw new Error("boom");
      }),
      inp,
      1000,
    );
    expect(r).toEqual({ ok: false, retryable: true, code: "send_exception" });
  });
});

describe("dispatchOnce", () => {
  it("claims a batch, processes each job and survives a job whose report fails", async () => {
    const { db, calls } = fakeDb({ claimed: [job({ id: "1" }), job({ id: "2" })] });
    let n = 0;
    const orig = db.query;
    db.query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes("job_finish") && ++n === 1) throw new Error("db blip");
      return orig(sql, params);
    });
    const l = log();
    expect(await dispatchOnce({ db, providers: sandbox(), log: l, batchSize: 2 })).toBe(2);
    expect(l.error).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.sql.includes("job_finish")).length).toBe(1);
  });
  it("does nothing when the queue is empty", async () => {
    const { db } = fakeDb();
    expect(await dispatchOnce({ db, providers: sandbox(), log: log() })).toBe(0);
  });
});
