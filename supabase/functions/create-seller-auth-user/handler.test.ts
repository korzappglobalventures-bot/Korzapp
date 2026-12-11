import { describe, expect, it, vi } from "vitest";
import { createHandler, normalizeIndianMobile } from "./handler.ts";

const URL_ = "https://proj.supabase.co";
const ENV = {
  SUPABASE_URL: URL_,
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  ALLOWED_ORIGINS: "https://admin.example.com",
};
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(
  opts: { env?: Record<string, string>; perm?: Response | Error; create?: Response | Error } = {},
) {
  const logs: Record<string, unknown>[] = [];
  const calls: { url: string; init?: RequestInit | undefined }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes("/rest/v1/rpc/has_permission")) {
      const r = opts.perm ?? jsonRes(200, true);
      if (r instanceof Error) throw r;
      return r.clone();
    }
    if (url.includes("/auth/v1/admin/users")) {
      const r = opts.create ?? jsonRes(200, { id: "11111111-2222-7333-8444-555555555555" });
      if (r instanceof Error) throw r;
      return r.clone();
    }
    throw new Error("unexpected url " + url);
  });
  const handle = createHandler({
    getEnv: () => opts.env ?? ENV,
    fetch: fetchMock as unknown as typeof fetch,
    log: (e) => logs.push(e),
    newRequestId: () => "req-1",
  });
  const call = (
    body: unknown,
    headers: Record<string, string> = { authorization: "Bearer jwt" },
    method = "POST",
  ) =>
    handle(
      new Request("https://fn.example.com/", {
        method,
        headers,
        body: method === "POST" ? JSON.stringify(body) : null,
      }),
    );
  return { call, calls, logs, fetchMock };
}

describe("normalizeIndianMobile", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["+91 98765-43210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["09876543210", "+919876543210"],
  ])("accepts %s", (input, out) => expect(normalizeIndianMobile(input)).toBe(out));
  it.each(["1234567890", "98765", "+14155550123", "abcdefghij", ""])("rejects %s", (input) =>
    expect(normalizeIndianMobile(input)).toBeNull(),
  );
});

describe("create-seller-auth-user", () => {
  it("creates the user after the database says the caller may onboard", async () => {
    const { call, calls, logs } = setup();
    const res = await call({ phone: "98765 43210" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user_id: "11111111-2222-7333-8444-555555555555" });
    const permCall = calls[0]!;
    expect((permCall.init!.headers as Record<string, string>).authorization).toBe("Bearer jwt");
    expect(JSON.parse(String(permCall.init!.body))).toEqual({ p_key: "sellers.onboard_assisted" });
    const createCall = calls[1]!;
    expect(JSON.parse(String(createCall.init!.body))).toEqual({
      phone: "+919876543210",
      phone_confirm: true,
    });
    expect(JSON.stringify(logs)).not.toContain("9876543210");
  });
  it("refuses when the caller lacks the permission and never calls the admin API", async () => {
    const { call, calls } = setup({ perm: jsonRes(200, false) });
    const res = await call({ phone: "9876543210" });
    expect(res.status).toBe(403);
    expect(calls.some((c) => c.url.includes("/auth/v1/admin"))).toBe(false);
  });
  it("401 without a bearer token", async () => {
    const { call } = setup();
    expect((await call({ phone: "9876543210" }, {})).status).toBe(401);
  });
  it("401 when the gateway rejects the caller's token", async () => {
    const { call } = setup({ perm: jsonRes(401, {}) });
    expect((await call({ phone: "9876543210" })).status).toBe(401);
  });
  it("400 on a bad phone or body", async () => {
    const { call } = setup();
    expect((await call({ phone: "12345" })).status).toBe(400);
    expect((await call({})).status).toBe(400);
    const bad = setup();
    const res = await bad.call("x");
    expect(res.status).toBe(400);
  });
  it("409 when the number already has an account", async () => {
    const { call } = setup({ create: jsonRes(422, { error_code: "phone_exists" }) });
    const res = await call({ phone: "9876543210" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "phone_already_registered" });
  });
  it("502 when the admin API fails or is unreachable", async () => {
    expect((await setup({ create: jsonRes(500, {}) }).call({ phone: "9876543210" })).status).toBe(
      502,
    );
    expect((await setup({ create: new Error("down") }).call({ phone: "9876543210" })).status).toBe(
      502,
    );
    expect((await setup({ perm: new Error("down") }).call({ phone: "9876543210" })).status).toBe(
      502,
    );
  });
  it("fails closed on bad config", async () => {
    const { call } = setup({ env: { ...ENV, SUPABASE_SERVICE_ROLE_KEY: "" } });
    expect((await call({ phone: "9876543210" })).status).toBe(500);
  });
  it("answers preflight only for allowed origins", async () => {
    const { call } = setup();
    const ok = await call(undefined, { origin: "https://admin.example.com" }, "OPTIONS");
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://admin.example.com");
    const evil = await call(undefined, { origin: "https://evil.example.com" }, "OPTIONS");
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });
  it("405 on GET", async () => {
    const { call } = setup();
    expect((await call(undefined, { authorization: "Bearer x" }, "GET")).status).toBe(405);
  });
});
