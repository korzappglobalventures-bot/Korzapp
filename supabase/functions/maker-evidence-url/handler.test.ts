import { describe, expect, it, vi } from "vitest";
import { createHandler } from "./handler.ts";

const URL_ = "https://proj.supabase.co";
const DOC = "b4700000-0000-7000-8000-0000000000d1";
const PATH =
  "sellers/b4700000-0000-7000-8000-0000000000a2/maker/b4700000-0000-7000-8000-0000000000f1.webp";
const ENV = {
  SUPABASE_URL: URL_,
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  ALLOWED_ORIGINS: "https://seller.example.com,https://admin.example.com",
};

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(
  opts: { env?: Record<string, string>; access?: Response | Error; sign?: Response | Error } = {},
) {
  const logs: Record<string, unknown>[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/rest/v1/rpc/access_maker_evidence")) {
      const r =
        opts.access ?? jsonRes(200, { bucket: "maker-evidence", path: PATH, seller_id: "x" });
      if (r instanceof Error) throw r;
      return r.clone();
    }
    if (url.includes("/storage/v1/object/sign/")) {
      const r =
        opts.sign ?? jsonRes(200, { signedURL: `/object/sign/maker-evidence/${PATH}?token=abc` });
      if (r instanceof Error) throw r;
      return r.clone();
    }
    throw new Error("unexpected url " + url + String(init?.method));
  });
  const handle = createHandler({
    getEnv: () => opts.env ?? ENV,
    fetch: fetchMock as unknown as typeof fetch,
    log: (e) => logs.push(e),
    newRequestId: () => "req-1",
  });
  return { handle, fetchMock, logs };
}

const post = (
  body: unknown,
  headers: Record<string, string> = { authorization: "Bearer user-jwt" },
) =>
  new Request(`${URL_}/functions/v1/maker-evidence-url`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("maker-evidence-url", () => {
  it("asks the database as the caller, then signs exactly the path it returned", async () => {
    const { handle, fetchMock } = setup();
    const res = await handle(post({ verification_id: DOC, index: 0 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: `${URL_}/storage/v1/object/sign/maker-evidence/${PATH}?token=abc`,
      expires_in: 60,
    });
    expect(res.headers.get("cache-control")).toBe("no-store");

    const [accessUrl, accessInit] = fetchMock.mock.calls[0]!;
    expect(String(accessUrl)).toBe(`${URL_}/rest/v1/rpc/access_maker_evidence`);
    const h = accessInit!.headers as Record<string, string>;
    expect(h.authorization).toBe("Bearer user-jwt"); // the caller's token, not the service key
    expect(h.apikey).toBe("anon-key");
    expect(h["content-profile"]).toBe("api");
    expect(JSON.parse(accessInit!.body as string)).toEqual({ p_verification_id: DOC, p_index: 0 });

    const [signUrl, signInit] = fetchMock.mock.calls[1]!;
    expect(String(signUrl)).toBe(`${URL_}/storage/v1/object/sign/maker-evidence/${PATH}`);
    expect((signInit!.headers as Record<string, string>).authorization).toBe("Bearer service-key");
    expect(JSON.parse(signInit!.body as string)).toEqual({ expiresIn: 60 });
  });

  it("never signs when the database refuses", async () => {
    const { handle, fetchMock } = setup({ access: jsonRes(400, { message: "not_found" }) });
    const res = await handle(post({ verification_id: DOC, index: 0 }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, "not_authenticated", 401],
    [400, "invalid_input", 400],
    [401, undefined, 401],
    [500, undefined, 502],
  ])("maps a database refusal %i %s to %i", async (status, message, expected) => {
    const { handle } = setup({ access: jsonRes(status, message ? { message } : {}) });
    expect((await handle(post({ verification_id: DOC, index: 0 }))).status).toBe(expected);
  });

  it("rejects a missing or malformed bearer token before calling anything", async () => {
    const { handle, fetchMock } = setup();
    expect((await handle(post({ verification_id: DOC, index: 0 }, {}))).status).toBe(401);
    expect(
      (await handle(post({ verification_id: DOC, index: 0 }, { authorization: "Basic abc" })))
        .status,
    ).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects bad bodies", async () => {
    const { handle, fetchMock } = setup();
    expect((await handle(post("not json"))).status).toBe(400);
    expect((await handle(post({}))).status).toBe(400);
    expect((await handle(post({ verification_id: "../../etc/passwd", index: 0 }))).status).toBe(
      400,
    );
    expect(
      (await handle(post({ verification_id: DOC, index: 0, pad: "x".repeat(2000) }))).status,
    ).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("only accepts POST (and answers CORS preflight for an allowed origin)", async () => {
    const { handle } = setup();
    expect((await handle(new Request(URL_, { method: "GET" }))).status).toBe(405);
    const pre = await handle(
      new Request(URL_, { method: "OPTIONS", headers: { origin: "https://seller.example.com" } }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe("https://seller.example.com");
    const other = await handle(
      new Request(URL_, { method: "OPTIONS", headers: { origin: "https://evil.example.com" } }),
    );
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("fails closed on a bad configuration", async () => {
    for (const env of [
      {},
      { ...ENV, SUPABASE_SERVICE_ROLE_KEY: "" },
      { ...ENV, ALLOWED_ORIGINS: "*" },
      { ...ENV, MAKER_URL_TTL_SECONDS: "9999" },
    ]) {
      const { handle, fetchMock } = setup({ env });
      expect((await handle(post({ verification_id: DOC, index: 0 }))).status).toBe(500);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("honours a configured lifetime", async () => {
    const { handle, fetchMock } = setup({ env: { ...ENV, MAKER_URL_TTL_SECONDS: "120" } });
    const body = (await (await handle(post({ verification_id: DOC, index: 0 }))).json()) as {
      expires_in: number;
    };
    expect(body.expires_in).toBe(120);
    expect(JSON.parse(fetchMock.mock.calls[1]![1]!.body as string)).toEqual({ expiresIn: 120 });
  });

  it("refuses an unexpected shape from the database", async () => {
    const { handle, fetchMock } = setup({
      access: jsonRes(200, { bucket: "store-logos", path: PATH }),
    });
    expect((await handle(post({ verification_id: DOC, index: 0 }))).status).toBe(502);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { handle: h2 } = setup({
      access: jsonRes(200, { bucket: "maker-evidence", path: "../escape.pdf" }),
    });
    expect((await h2(post({ verification_id: DOC, index: 0 }))).status).toBe(502);
  });

  it("returns 502 when an upstream is unreachable or signing fails", async () => {
    expect(
      (await setup({ access: new Error("down") }).handle(post({ verification_id: DOC, index: 0 })))
        .status,
    ).toBe(502);
    expect(
      (await setup({ sign: new Error("down") }).handle(post({ verification_id: DOC, index: 0 })))
        .status,
    ).toBe(502);
    expect(
      (await setup({ sign: jsonRes(500, {}) }).handle(post({ verification_id: DOC, index: 0 })))
        .status,
    ).toBe(502);
    expect(
      (await setup({ sign: jsonRes(404, {}) }).handle(post({ verification_id: DOC, index: 0 })))
        .status,
    ).toBe(404);
    expect(
      (
        await setup({ sign: jsonRes(200, { signedURL: "https://evil" }) }).handle(
          post({ verification_id: DOC, index: 0 }),
        )
      ).status,
    ).toBe(502);
  });

  it("logs no token, path, URL or key", async () => {
    const { handle, logs } = setup();
    await handle(post({ verification_id: DOC, index: 0 }));
    const text = JSON.stringify(logs);
    expect(text).not.toContain("user-jwt");
    expect(text).not.toContain("service-key");
    expect(text).not.toContain("sellers/");
    expect(text).not.toContain("token=");
    expect(logs.at(-1)).toMatchObject({
      event: "url_issued",
      request_id: "req-1",
      verification_id: DOC,
    });
  });
});
