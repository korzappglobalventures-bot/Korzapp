import { describe, expect, it, vi } from "vitest";
import { createMsg91Provider, MSG91_OTP_URL } from "./msg91.ts";
import { createSandboxProvider } from "./sandbox.ts";

const MSG = { to: "919876543210", otp: "482913", requestId: "msg_abc" };

describe("sandbox provider", () => {
  it("sends nothing, reports success and logs the masked number without the OTP by default", async () => {
    const log = vi.fn();
    const r = await createSandboxProvider({ logOtp: false, log }).send(MSG);
    expect(r).toEqual({ ok: true, providerRef: "sandbox-msg_abc" });
    expect(log).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(log.mock.calls[0]?.[0]);
    expect(line).toContain("+91******3210");
    expect(line).not.toContain("482913");
    expect(line).not.toContain("9876543210");
  });

  it("includes the OTP only when logOtp is on, still with the masked number", async () => {
    const log = vi.fn();
    await createSandboxProvider({ logOtp: true, log }).send(MSG);
    const entry = log.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(entry["otp"]).toBe("482913");
    expect(JSON.stringify(entry)).not.toContain("9876543210");
  });
});

describe("msg91 provider", () => {
  const make = (fetchFn: typeof fetch, timeoutMs?: number) =>
    createMsg91Provider({
      authKey: "AUTHKEY-123",
      templateId: "TPL-1",
      fetchFn,
      ...(timeoutMs ? { timeoutMs } : {}),
    });
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("posts the template, number and OTP, with the auth key in a header and not in the URL", async () => {
    const fetchFn = vi.fn(async () => json(200, { type: "success", request_id: "req-9" }));
    const r = await make(fetchFn as unknown as typeof fetch).send(MSG);

    expect(r).toEqual({ ok: true, providerRef: "req-9" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.origin + url.pathname).toBe(MSG91_OTP_URL);
    expect(url.searchParams.get("template_id")).toBe("TPL-1");
    expect(url.searchParams.get("mobile")).toBe("919876543210");
    expect(url.searchParams.get("otp")).toBe("482913");
    expect(url.toString()).not.toContain("AUTHKEY-123");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["authkey"]).toBe("AUTHKEY-123");
  });

  it("treats a 200 with type=error as a non-retryable refusal and leaks no provider text", async () => {
    const fetchFn = async () =>
      json(200, { type: "error", message: "Invalid mobile 919876543210" });
    const r = await make(fetchFn as unknown as typeof fetch).send(MSG);
    expect(r).toEqual({ ok: false, retryable: false, code: "provider_rejected" });
    expect(JSON.stringify(r)).not.toContain("9876543210");
  });

  it("treats an unreadable success body as a refusal, not a send", async () => {
    const fetchFn = async () => new Response("<html>oops</html>", { status: 200 });
    expect(await make(fetchFn as unknown as typeof fetch).send(MSG)).toEqual({
      ok: false,
      retryable: false,
      code: "provider_rejected",
    });
  });

  it.each([
    [429, "provider_rate_limited", true],
    [500, "provider_unavailable", true],
    [503, "provider_unavailable", true],
    [401, "provider_auth", false],
    [403, "provider_auth", false],
    [400, "provider_rejected", false],
  ])("maps HTTP %i to %s (retryable=%s)", async (status, code, retryable) => {
    const fetchFn = async () => json(status, { type: "error" });
    expect(await make(fetchFn as unknown as typeof fetch).send(MSG)).toEqual({
      ok: false,
      retryable,
      code,
    });
  });

  it("never follows redirects, so the authkey header cannot leave the MSG91 origin", async () => {
    const fetchFn = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: "https://evil.test/" } }),
    );
    const r = await make(fetchFn as unknown as typeof fetch).send(MSG);
    expect((fetchFn.mock.calls[0] as unknown as [URL, RequestInit])[1].redirect).toBe("manual");
    expect(r).toEqual({ ok: false, retryable: false, code: "provider_rejected" });
  });

  it("reports a network failure as retryable and does not throw", async () => {
    const fetchFn = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await make(fetchFn as unknown as typeof fetch).send(MSG)).toEqual({
      ok: false,
      retryable: true,
      code: "provider_unreachable",
    });
  });

  it("times out instead of hanging past the hook budget", async () => {
    const fetchFn = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    const started = Date.now();
    const r = await make(fetchFn as unknown as typeof fetch, 50).send(MSG);
    expect(r).toEqual({ ok: false, retryable: true, code: "provider_timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
