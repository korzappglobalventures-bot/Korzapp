import { describe, expect, it, vi } from "vitest";
import { createHandler } from "./handler.ts";
import { hmacSha256Hex } from "../_shared/razorpay-http.ts";

const SECRET = "mock_hl_secret_fake_0001";
const BODY =
  '{"id":"mock:ext1:booked","external_id":"ext1","status":"booked","occurred_at":"2026-01-01T00:00:00.000Z"}';
const env = (extra: Record<string, string> = {}) => ({
  HYPERLOCAL_MOCK_WEBHOOK_SECRETS: SECRET,
  SUPABASE_URL: "https://x.supabase.test/",
  SUPABASE_SERVICE_ROLE_KEY: "service-key-fake-0000000000",
  ...extra,
});

async function call(
  opts: {
    provider?: string;
    body?: string;
    secret?: string;
    fetch?: unknown;
    env?: Record<string, string>;
    method?: string;
  } = {},
) {
  const body = opts.body ?? BODY;
  const sig = await hmacSha256Hex(opts.secret ?? SECRET, body);
  const f = (opts.fetch ?? vi.fn(async () => new Response("1", { status: 200 }))) as ReturnType<
    typeof vi.fn
  >;
  const logs: Array<Record<string, unknown>> = [];
  const handle = createHandler({
    getEnv: () => opts.env ?? env(),
    fetch: f as unknown as typeof fetch,
    log: (e) => logs.push(e),
    newRequestId: () => "req-1",
  });
  const res = await handle(
    new Request(`https://fn.test/hyperlocal-webhook?provider=${opts.provider ?? "mock"}`, {
      method: opts.method ?? "POST",
      headers: {
        "x-mock-signature": sig,
        "content-type": "application/json",
        authorization: "Bearer should-not-be-forwarded",
      },
      ...((opts.method ?? "POST") === "POST" ? { body } : {}),
    }),
  );
  return { res, f, logs };
}

describe("hyperlocal-webhook", () => {
  it("queues a verified body unchanged and answers 200", async () => {
    const { res, f } = await call();
    expect(res.status).toBe(200);
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://x.supabase.test/rest/v1/rpc/enqueue_delivery_webhook");
    const sent = JSON.parse(String(init.body));
    expect(sent.p_provider).toBe("mock");
    expect(sent.p_raw_body).toBe(BODY);
    expect(Object.keys(sent.p_headers).sort()).toEqual(["content-type", "x-mock-signature"]);
  });
  it("rejects a bad signature with 401 and queues nothing", async () => {
    const { res, f } = await call({ secret: "another_secret_fake_9999" });
    expect(res.status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it("answers 501 for a partner without a verifier and queues nothing", async () => {
    const { res, f } = await call({ provider: "porter" });
    expect(res.status).toBe(501);
    expect(f).not.toHaveBeenCalled();
  });
  it("rejects an unknown provider and a GET", async () => {
    expect((await call({ provider: "x" })).res.status).toBe(400);
    expect((await call({ method: "GET" })).res.status).toBe(405);
  });
  it("answers 503, never 200, when the enqueue fails", async () => {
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
  });
  it("fails closed with no secret", async () => {
    expect(
      (
        await call({
          env: { SUPABASE_URL: "https://x.supabase.test/", SUPABASE_SERVICE_ROLE_KEY: "k" },
        })
      ).res.status,
    ).toBe(500);
  });
  it("never logs the body or a secret", async () => {
    const { logs } = await call();
    const text = JSON.stringify(logs);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("ext1");
  });
});
