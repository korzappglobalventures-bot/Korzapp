import { describe, expect, it, vi } from "vitest";
import { createHandler, normalisePhone } from "./handler.ts";

const ORIGIN = "http://localhost:5174";
const BASE_ENV = {
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  ALLOWED_ORIGINS: ORIGIN,
  APP_ENV: "dev",
  DEV_OTP_ENABLED: "true",
};

interface World {
  marker?: boolean;
  user?: { exists: boolean; dev_otp: boolean; claimable?: boolean; id: string | null };
  adminStatus?: number;
}

function setup(world: World = {}, env: Record<string, string | undefined> = BASE_ENV) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method: init?.method ?? "GET", body });
    if (url.endsWith("/rpc/dev_otp_marker"))
      return new Response(JSON.stringify(world.marker ?? true));
    if (url.endsWith("/rpc/dev_otp_user"))
      return new Response(
        JSON.stringify(world.user ?? { exists: false, dev_otp: false, id: null }),
      );
    return new Response("{}", { status: world.adminStatus ?? 200 });
  });
  let t = 1_000_000;
  const handle = createHandler({
    getEnv: () => env,
    fetch: fetchFn as unknown as typeof fetch,
    log: () => {},
    now: () => t,
    newRequestId: () => "req",
    randomPassword: () => "pw-random",
  });
  const call = (body: unknown, headers: Record<string, string> = {}) =>
    handle(
      new Request("https://x/f", {
        method: "POST",
        headers: { origin: ORIGIN, ...headers },
        body: JSON.stringify(body),
      }),
    );
  return { call, calls, advance: (ms: number) => (t += ms) };
}

describe("normalisePhone", () => {
  it("accepts the usual shapes and refuses the rest", () => {
    expect(normalisePhone("98765 43210")).toBe("+919876543210");
    expect(normalisePhone("+91-9876543210")).toBe("+919876543210");
    expect(normalisePhone("09876543210")).toBe("+919876543210");
    expect(normalisePhone("1234567890")).toBeNull();
    expect(normalisePhone(5)).toBeNull();
  });
});

describe("dev-otp-signin", () => {
  it("answers the browser preflight only for an allowed origin", async () => {
    const { call } = setup();
    const ok = await createHandler({ getEnv: () => BASE_ENV })(
      new Request("https://x/f", { method: "OPTIONS", headers: { origin: ORIGIN } }),
    );
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-headers")).toContain("apikey");
    const bad = await createHandler({ getEnv: () => BASE_ENV })(
      new Request("https://x/f", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    expect(call).toBeTypeOf("function");
  });

  it("start says dev for a new number", async () => {
    const { call } = setup();
    const r = await call({ action: "start", phone: "9876543210" });
    expect(await r.json()).toEqual({ mode: "dev" });
  });

  it("start says dev for an account this function made, normal for any other account", async () => {
    const mine = setup({ user: { exists: true, dev_otp: true, id: "u1" } });
    expect(await (await mine.call({ action: "start", phone: "9876543210" })).json()).toEqual({
      mode: "dev",
    });
    const other = setup({ user: { exists: true, dev_otp: false, id: "u2" } });
    expect(await (await other.call({ action: "start", phone: "9876543210" })).json()).toEqual({
      mode: "normal",
    });
  });

  it("is off, and touches nothing, when APP_ENV is not dev or the switch is not true", async () => {
    for (const env of [
      { ...BASE_ENV, APP_ENV: "production" },
      { ...BASE_ENV, APP_ENV: undefined },
      { ...BASE_ENV, DEV_OTP_ENABLED: undefined },
      { ...BASE_ENV, DEV_OTP_ENABLED: "yes" },
    ]) {
      const { call, calls } = setup({}, env);
      expect(await (await call({ action: "start", phone: "9876543210" })).json()).toEqual({
        mode: "normal",
      });
      const v = await call({ action: "verify", phone: "9876543210", code: "123456" });
      expect(v.status).toBe(403);
      expect(calls).toHaveLength(0);
    }
  });

  it("is off when the database has no dev marker", async () => {
    const { call, calls } = setup({ marker: false });
    expect(await (await call({ action: "start", phone: "9876543210" })).json()).toEqual({
      mode: "normal",
    });
    const v = await call({ action: "verify", phone: "9876543210", code: "123456" });
    expect(v.status).toBe(403);
    expect(calls.some((c) => c.url.includes("/auth/v1/admin"))).toBe(false);
  });

  it("verify with the right code creates a new flagged, confirmed user and returns the password", async () => {
    const { call, calls } = setup();
    const r = await call({ action: "verify", phone: "98765 43210", code: "123456" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ password: "pw-random" });
    const create = calls.find((c) => c.url.endsWith("/auth/v1/admin/users"));
    expect(create?.method).toBe("POST");
    expect(create?.body).toEqual({
      phone: "+919876543210",
      phone_confirm: true,
      password: "pw-random",
      app_metadata: { dev_otp: true },
    });
  });

  it("verify for a returning dev account updates the password", async () => {
    const { call, calls } = setup({ user: { exists: true, dev_otp: true, id: "u1" } });
    const r = await call({ action: "verify", phone: "9876543210", code: "123456" });
    expect(r.status).toBe(200);
    const put = calls.find((c) => c.url.endsWith("/auth/v1/admin/users/u1"));
    expect(put?.method).toBe("PUT");
  });

  it("claims an abandoned empty signup and flags it dev_otp", async () => {
    const { call, calls } = setup({
      user: { exists: true, dev_otp: false, claimable: true, id: "old" },
    });
    expect(await (await call({ action: "start", phone: "9876543210" })).json()).toEqual({
      mode: "dev",
    });
    const r = await call({ action: "verify", phone: "9876543210", code: "123456" });
    expect(r.status).toBe(200);
    const put = calls.find((c) => c.url.endsWith("/auth/v1/admin/users/old"));
    expect(put?.body).toEqual({
      password: "pw-random",
      phone_confirm: true,
      app_metadata: { dev_otp: true },
    });
  });

  it("never signs in an account it did not create", async () => {
    const { call, calls } = setup({ user: { exists: true, dev_otp: false, id: "staff" } });
    const r = await call({ action: "verify", phone: "9999900003", code: "123456" });
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ error: "not_dev_account" });
    expect(calls.some((c) => c.url.includes("/auth/v1/admin"))).toBe(false);
  });

  it("refuses a wrong code without writing anything", async () => {
    const { call, calls } = setup();
    const r = await call({ action: "verify", phone: "9876543210", code: "000000" });
    expect(r.status).toBe(401);
    expect(calls.some((c) => c.url.includes("/auth/v1/admin"))).toBe(false);
  });

  it("uses the configured code", async () => {
    const { call } = setup({}, { ...BASE_ENV, DEV_OTP_CODE: "654321" });
    expect((await call({ action: "verify", phone: "9876543210", code: "123456" })).status).toBe(
      401,
    );
    expect((await call({ action: "verify", phone: "9876543210", code: "654321" })).status).toBe(
      200,
    );
  });

  it("rejects bad input", async () => {
    const { call } = setup();
    expect((await call({ action: "start", phone: "123" })).status).toBe(400);
    expect((await call({ action: "nope", phone: "9876543210" })).status).toBe(400);
  });

  it("rate limits one number, then lets it through after a minute", async () => {
    const { call, advance } = setup();
    let last = 0;
    for (let i = 0; i < 11; i++)
      last = (await call({ action: "start", phone: "9876543210" })).status;
    expect(last).toBe(429);
    advance(61_000);
    expect((await call({ action: "start", phone: "9876543210" })).status).toBe(200);
  });

  it("answers 500 when misconfigured", async () => {
    const { call } = setup({}, { ...BASE_ENV, SUPABASE_SERVICE_ROLE_KEY: "" });
    expect((await call({ action: "start", phone: "9876543210" })).status).toBe(500);
  });

  it("answers 502 when the admin write fails", async () => {
    const { call } = setup({ adminStatus: 500 });
    expect((await call({ action: "verify", phone: "9876543210", code: "123456" })).status).toBe(
      502,
    );
  });
});
