import { describe, expect, it, vi } from "vitest";
import { createHandler } from "./handler.ts";
import { hmacSha256Hex } from "../_shared/razorpay-http.ts";

const SECRET = "whsec_test_fake_secret_0001";
const OLD = "whsec_test_fake_secret_0000";
const BODY =
  '{"entity":"event",  "event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_FAKE1","amount":100}}}}';

const env = (extra: Record<string, string> = {}) => ({
  RAZORPAY_WEBHOOK_SECRETS: `${SECRET},${OLD}`,
  SUPABASE_URL: "https://x.supabase.test/",
  SUPABASE_SERVICE_ROLE_KEY: "service-key-fake-0000000000",
  ...extra,
});

async function call(
  opts: {
    body?: string;
    secret?: string;
    headers?: Record<string, string>;
    fetch?: unknown;
    env?: Record<string, string>;
  } = {},
) {
  const body = opts.body ?? BODY;
  const sig = await hmacSha256Hex(opts.secret ?? SECRET, body);
  const logs: Array<Record<string, unknown>> = [];
  const f = (opts.fetch ?? vi.fn(async () => new Response("1", { status: 200 }))) as ReturnType<
    typeof vi.fn
  >;
  const handle = createHandler({
    getEnv: () => opts.env ?? env(),
    fetch: f as unknown as typeof fetch,
    log: (e) => logs.push(e),
    newRequestId: () => "req-1",
    enqueueTimeoutMs: 50,
  });
  const res = await handle(
    new Request("https://f.test/pa-webhook", {
      method: "POST",
      body,
      headers: {
        "x-razorpay-signature": sig,
        "x-razorpay-event-id": "evt_1",
        "content-type": "application/json",
        ...(opts.headers ?? {}),
      },
    }),
  );
  return { res, f, logs };
}

describe("pa-webhook", () => {
  it("valid signature on the raw text: enqueues the raw body and headers unchanged, answers 200", async () => {
    const { res, f } = await call();
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.test/rest/v1/rpc/enqueue_payment_webhook");
    const sent = JSON.parse(String(init.body));
    expect(sent.p_raw_body).toBe(BODY); // byte for byte, odd spacing included
    expect(sent.p_provider).toBe("razorpay");
    expect(sent.p_headers["x-razorpay-event-id"]).toBe("evt_1");
    expect(Object.keys(sent.p_headers).sort()).toEqual([
      "content-type",
      "x-razorpay-event-id",
      "x-razorpay-signature",
    ]);
    expect((init.headers as Record<string, string>)["content-profile"]).toBe("api");
  });
  it("a re-serialised body fails the signature: 401, nothing enqueued", async () => {
    const sig = await hmacSha256Hex(SECRET, BODY);
    const { res, f } = await call({
      body: JSON.stringify(JSON.parse(BODY)),
      headers: { "x-razorpay-signature": sig },
    });
    expect(res.status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it("missing or wrong signature: 401, nothing enqueued", async () => {
    expect((await call({ headers: { "x-razorpay-signature": "" } })).res.status).toBe(401);
    const wrong = await call({ secret: "not-the-secret" });
    expect(wrong.res.status).toBe(401);
    expect(wrong.f).not.toHaveBeenCalled();
  });
  it("rotation: a body signed with the OLD secret is accepted while it is listed, refused after", async () => {
    expect((await call({ secret: OLD })).res.status).toBe(200);
    expect(
      (await call({ secret: OLD, env: env({ RAZORPAY_WEBHOOK_SECRETS: SECRET }) })).res.status,
    ).toBe(401);
  });
  it("oversized body: 413 before any enqueue (declared length and real length)", async () => {
    const big = "x".repeat(256 * 1024 + 1);
    const a = await call({ body: big });
    expect(a.res.status).toBe(413);
    expect(a.f).not.toHaveBeenCalled();
    const lowered = await call({ env: env({ PA_WEBHOOK_MAX_BODY_BYTES: "50" }) });
    expect(lowered.res.status).toBe(413);
    const raised = await call({ body: big, env: env({ PA_WEBHOOK_MAX_BODY_BYTES: "99999999" }) }); // can only lower
    expect(raised.res.status).toBe(413);
    expect((await call({ body: "y".repeat(256 * 1024) })).res.status).toBe(200); // exactly the cap is fine
  });
  it("enqueue failure, 5xx from the database, or a hang returns 5xx (never 200)", async () => {
    expect(
      (await call({ fetch: vi.fn(async () => new Response("no", { status: 500 })) })).res.status,
    ).toBe(503);
    expect(
      (
        await call({
          fetch: vi.fn(async () => {
            throw new Error("down");
          }),
        })
      ).res.status,
    ).toBe(503);
    const hang = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_, rej) =>
          init.signal?.addEventListener("abort", () => rej(new Error("abort"))),
        ),
    );
    expect((await call({ fetch: hang })).res.status).toBe(503);
  });
  it("a payload_too_large answer from the database is also a 5xx, not a 200", async () => {
    expect(
      (
        await call({
          fetch: vi.fn(
            async () => new Response('{"message":"payload_too_large"}', { status: 400 }),
          ),
        })
      ).res.status,
    ).toBe(503);
  });
  it("never logs the body, the signature or a secret", async () => {
    const outcomes = [
      await call(),
      await call({ secret: "bad" }),
      await call({ fetch: vi.fn(async () => new Response("", { status: 500 })) }),
    ];
    const dump = JSON.stringify(outcomes.flatMap((o) => o.logs));
    for (const secret of [
      SECRET,
      OLD,
      "service-key-fake-0000000000",
      "pay_FAKE1",
      await hmacSha256Hex(SECRET, BODY),
    ])
      expect(dump).not.toContain(secret);
  });
  it("fails closed when a setting is missing, and refuses other methods", async () => {
    expect(
      (await call({ env: { SUPABASE_URL: "https://x", SUPABASE_SERVICE_ROLE_KEY: "k" } })).res
        .status,
    ).toBe(500);
    const h = createHandler({ getEnv: () => env(), log: () => undefined });
    expect((await h(new Request("https://f.test/", { method: "GET" }))).status).toBe(405);
  });
});
