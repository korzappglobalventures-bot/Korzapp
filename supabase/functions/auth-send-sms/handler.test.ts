import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createHandler } from "./handler.ts";

const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const SECRET = `v1,whsec_${KEY.toString("base64")}`;
const NOW_MS = 1_800_000_000_000;
const OTP = "482913";
const PHONE = "+919876543210";

const DEV_ENV = { APP_ENV: "dev", SEND_SMS_HOOK_SECRET: SECRET };

function payload(overrides: { phone?: unknown; otp?: unknown } = {}): string {
  return JSON.stringify({
    user: { id: "u1", phone: "phone" in overrides ? overrides.phone : PHONE },
    sms: { otp: "otp" in overrides ? overrides.otp : OTP },
  });
}

function signedRequest(
  body: string,
  opts: { key?: Buffer; ts?: number; id?: string; method?: string; contentLength?: string } = {},
): Request {
  const id = opts.id ?? "msg_1";
  const ts = opts.ts ?? NOW_MS / 1000;
  const sig = createHmac("sha256", opts.key ?? KEY)
    .update(`${id}.${ts}.${body}`)
    .digest("base64");
  const headers: Record<string, string> = {
    "webhook-id": id,
    "webhook-timestamp": String(ts),
    "webhook-signature": `v1,${sig}`,
    "content-type": "application/json",
  };
  if (opts.contentLength) headers["content-length"] = opts.contentLength;
  const method = opts.method ?? "POST";
  return new Request("https://example.test/functions/v1/auth-send-sms", {
    method,
    headers,
    ...(method === "POST" ? { body } : {}),
  });
}

function harness(env: Record<string, string | undefined> = DEV_ENV, fetchFn?: typeof fetch) {
  const log = vi.fn();
  const handler = createHandler({
    getEnv: () => env,
    log,
    now: () => NOW_MS,
    ...(fetchFn ? { fetchFn } : {}),
  });
  const logged = () => JSON.stringify(log.mock.calls);
  return { handler, log, logged };
}

async function bodyOf(res: Response): Promise<unknown> {
  return JSON.parse(await res.text());
}

describe("auth-send-sms: happy path (sandbox)", () => {
  it("returns 200 {} for a correctly signed Indian number", async () => {
    const { handler, log } = harness();
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await bodyOf(res)).toEqual({});
    expect(log.mock.calls.map((c) => (c[0] as { event: string }).event)).toEqual([
      "sms.sandbox",
      "sms.sent",
    ]);
  });

  it("accepts a number without the leading +", async () => {
    const { handler } = harness();
    expect((await handler(signedRequest(payload({ phone: "919876543210" })))).status).toBe(200);
  });

  it("never logs the OTP or the full number by default", async () => {
    const { handler, logged } = harness();
    await handler(signedRequest(payload()));
    expect(logged()).not.toContain(OTP);
    expect(logged()).not.toContain("9876543210");
    expect(logged()).toContain("+91******3210");
  });

  it("logs the OTP only when the dev-only sandbox flag is set", async () => {
    const { handler, logged } = harness({ ...DEV_ENV, SMS_SANDBOX_LOG_OTP: "true" });
    await handler(signedRequest(payload()));
    expect(logged()).toContain(OTP);
    expect(logged()).not.toContain("9876543210");
  });

  it("never logs the secret, signature or raw body", async () => {
    const { handler, logged } = harness();
    await handler(signedRequest(payload()));
    expect(logged()).not.toContain(KEY.toString("base64"));
    expect(logged()).not.toContain("webhook-signature");
    expect(logged()).not.toContain('"user"');
  });

  it("accepts a signature from the old secret during rotation", async () => {
    const newKey = Buffer.from("fedcba9876543210fedcba9876543210");
    const env = {
      ...DEV_ENV,
      SEND_SMS_HOOK_SECRET: `v1,whsec_${newKey.toString("base64")}|${SECRET}`,
    };
    const { handler } = harness(env);
    expect((await handler(signedRequest(payload()))).status).toBe(200);
  });
});

describe("auth-send-sms: authorization (verify_jwt=false, signature is the only gate)", () => {
  it("rejects an unsigned request and never reaches the provider", async () => {
    const { handler, log } = harness();
    const res = await handler(
      new Request("https://example.test/", { method: "POST", body: payload() }),
    );
    expect(res.status).toBe(401);
    expect(await bodyOf(res)).toEqual({
      error: { http_code: 401, message: "Invalid webhook signature" },
    });
    expect(log.mock.calls.some((c) => (c[0] as { event: string }).event === "sms.sandbox")).toBe(
      false,
    );
  });

  it("rejects a signature made with the wrong secret", async () => {
    const { handler } = harness();
    const res = await handler(signedRequest(payload(), { key: Buffer.from("x".repeat(32)) }));
    expect(res.status).toBe(401);
  });

  it("rejects a body that was changed after signing", async () => {
    const { handler } = harness();
    const good = signedRequest(payload());
    const tampered = new Request(good.url, {
      method: "POST",
      headers: good.headers,
      body: payload({ phone: "+919000000000" }),
    });
    expect((await handler(tampered)).status).toBe(401);
  });

  it("rejects a replay outside the 5 minute window", async () => {
    const { handler, log } = harness();
    const res = await handler(signedRequest(payload(), { ts: NOW_MS / 1000 - 600 }));
    expect(res.status).toBe(401);
    expect(JSON.stringify(log.mock.calls)).toContain("timestamp_out_of_tolerance");
  });

  it("answers 401 identically whatever the failure reason", async () => {
    const { handler } = harness();
    const stale = await handler(signedRequest(payload(), { ts: NOW_MS / 1000 - 600 }));
    const forged = await handler(signedRequest(payload(), { key: Buffer.from("y".repeat(32)) }));
    expect(await bodyOf(stale)).toEqual(await bodyOf(forged));
  });

  it("rejects non-POST methods", async () => {
    const { handler } = harness();
    const res = await handler(signedRequest(payload(), { method: "GET" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });
});

describe("auth-send-sms: fails closed on bad configuration", () => {
  it("returns 500 when the hook secret is missing, and does not accept a request", async () => {
    const { handler, log } = harness({ APP_ENV: "dev" });
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(JSON.stringify(log.mock.calls)).toContain("SEND_SMS_HOOK_SECRET is required");
  });

  it("refuses the sandbox in production", async () => {
    const { handler } = harness({ ...DEV_ENV, APP_ENV: "production", SMS_PROVIDER: "sandbox" });
    expect((await handler(signedRequest(payload()))).status).toBe(500);
  });

  it("treats an unset APP_ENV as production", async () => {
    const { handler } = harness({ SEND_SMS_HOOK_SECRET: SECRET });
    expect((await handler(signedRequest(payload()))).status).toBe(500);
  });
});

describe("auth-send-sms: payload validation and SMS-pumping defence", () => {
  it.each([
    ["US number", "+14155552671"],
    ["UK number", "+447911123456"],
    ["short number", "+91987654"],
    ["missing phone", undefined],
    ["non-string phone", 919876543210],
  ])("refuses %s before any provider call", async (_label, phone) => {
    const { handler, log } = harness();
    const res = await handler(signedRequest(payload({ phone })));
    expect(res.status).toBe(400);
    expect(JSON.stringify(log.mock.calls)).not.toContain("sms.sandbox");
  });

  it("does not put the refused number in the log", async () => {
    const { handler, logged } = harness();
    await handler(signedRequest(payload({ phone: "+14155552671" })));
    expect(logged()).not.toContain("4155552671");
  });

  it.each([
    ["missing otp", undefined],
    ["short otp", "123"],
    ["non-numeric otp", "12ab56"],
    ["numeric otp", 123456],
  ])("rejects %s", async (_label, otp) => {
    const { handler } = harness();
    expect((await handler(signedRequest(payload({ otp })))).status).toBe(400);
  });

  it("rejects a body that is not JSON (but is validly signed)", async () => {
    const { handler } = harness();
    expect((await handler(signedRequest("not json"))).status).toBe(400);
  });

  it("rejects JSON null", async () => {
    const { handler } = harness();
    expect((await handler(signedRequest("null"))).status).toBe(400);
  });

  it("rejects an oversized body before verifying it", async () => {
    const { handler } = harness();
    expect((await handler(signedRequest("x".repeat(20_000)))).status).toBe(413);
  });

  it("enforces the size cap on bytes actually received, ignoring Content-Length", async () => {
    const { handler } = harness();
    // Valid headers, a lying content-length, and a chunked body with no length at all.
    const good = signedRequest(payload(), { contentLength: "10" });
    const chunks = Array.from({ length: 20 }, () => new Uint8Array(1024));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        controller.close();
      },
    });
    const req = new Request(good.url, {
      method: "POST",
      headers: good.headers,
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect((await handler(req)).status).toBe(413);
  });

  it("counts multi-byte characters as bytes, not UTF-16 units", async () => {
    const { handler } = harness();
    // 6000 x 3-byte characters = 18000 bytes but only 6000 string units.
    expect((await handler(signedRequest("€".repeat(6000)))).status).toBe(413);
  });

  it("does not read the body of a request that has no valid signature headers", async () => {
    const { handler } = harness();
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(1024));
        if (pulls > 1000) controller.close();
      },
    });
    const req = new Request("https://example.test/", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect((await handler(req)).status).toBe(401);
    expect(pulls).toBeLessThan(5);
  });

  it("rejects an oversized signature header without verifying it", async () => {
    const { handler } = harness();
    const good = signedRequest(payload());
    const headers = new Headers(good.headers);
    headers.set("webhook-signature", `v1,${"A".repeat(5000)}`);
    const res = await handler(new Request(good.url, { method: "POST", headers, body: payload() }));
    expect(res.status).toBe(401);
  });

  it("rejects a validly signed body that is not valid UTF-8", async () => {
    const { handler } = harness();
    const id = "msg_1";
    const ts = NOW_MS / 1000;
    const bad = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]); // {\xff\xfe}
    const sig = createHmac("sha256", KEY)
      .update(Buffer.concat([Buffer.from(`${id}.${ts}.`), bad]))
      .digest("base64");
    const req = new Request("https://example.test/", {
      method: "POST",
      headers: {
        "webhook-id": id,
        "webhook-timestamp": String(ts),
        "webhook-signature": `v1,${sig}`,
      },
      body: bad,
    });
    expect((await handler(req)).status).toBe(400);
  });

  it("fails closed with a 500 when the configured secret is too weak", async () => {
    const { handler, log } = harness({ ...DEV_ENV, SEND_SMS_HOOK_SECRET: "v1,whsec_AA==" });
    const res = await handler(signedRequest(payload(), { key: Buffer.from([0]) }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(log.mock.calls)).toContain("at least 24 bytes");
  });
});

describe("auth-send-sms: provider outcomes map to Auth's retry contract", () => {
  const msg91Env = {
    APP_ENV: "production",
    SEND_SMS_HOOK_SECRET: SECRET,
    SMS_PROVIDER: "msg91",
    MSG91_AUTH_KEY: "AUTHKEY-123",
    MSG91_OTP_TEMPLATE_ID: "TPL-1",
  };

  it("delivers through msg91 and returns 200 when the provider accepts", async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(JSON.stringify({ type: "success", request_id: "r1" }), { status: 200 }),
    );
    const { handler, logged } = harness(msg91Env, fetchFn as unknown as typeof fetch);
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(200);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(logged()).not.toContain("AUTHKEY-123");
    expect(logged()).not.toContain(OTP);
  });

  it("answers 503 + retry-after for a transient provider failure so Auth retries", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 503 }));
    const { handler } = harness(msg91Env, fetchFn as unknown as typeof fetch);
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("1");
    expect(await bodyOf(res)).toEqual({
      error: { http_code: 503, message: "Could not send the verification code. Try again later." },
    });
  });

  it("answers 502 without retry-after when the provider refuses", async () => {
    const fetchFn = vi.fn(
      async () => new Response(JSON.stringify({ type: "error" }), { status: 200 }),
    );
    const { handler } = harness(msg91Env, fetchFn as unknown as typeof fetch);
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(502);
    expect(res.headers.get("retry-after")).toBeNull();
  });

  it("kill switch: SMS_PROVIDER=disabled answers 503 without retry and calls nothing", async () => {
    const fetchFn = vi.fn();
    const { handler } = harness(
      { ...DEV_ENV, SMS_PROVIDER: "disabled" },
      fetchFn as unknown as typeof fetch,
    );
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("turns an unexpected exception into a generic 500 that leaks nothing", async () => {
    const log = vi.fn();
    const handler = createHandler({
      getEnv: () => {
        throw new Error(`boom ${PHONE} ${OTP}`);
      },
      log,
    });
    const res = await handler(signedRequest(payload()));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(OTP);
    expect(JSON.stringify(log.mock.calls)).not.toContain(OTP);
  });
});
