import { describe, expect, it, vi } from "vitest";
import { encodeBase64 } from "./config.ts";
import { decryptKycValue } from "../_shared/kyc-envelope.ts";
import { LocalKekWrapper } from "../_shared/kms.ts";
import { createHandler } from "./handler.ts";

const KEK_BYTES = new Uint8Array(32).fill(7);
const KEK = encodeBase64(KEK_BYTES);
const RETURN = "12360000-0000-7000-8000-000000000001";
const ENV = {
  APP_ENV: "dev",
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_ANON_KEY: "anon-key",
  KYC_KEK_BASE64: KEK,
};
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const OPEN = { applies: true, can_set: true, state: "needed" };

function unbase64(b64: string): Uint8Array {
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function setup(opts: { env?: Record<string, string>; gate?: Response | Error } = {}) {
  const logs: Record<string, unknown>[] = [];
  const calls: { url: string; init?: RequestInit | undefined }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    const r = opts.gate ?? jsonRes(200, OPEN);
    if (r instanceof Error) throw r;
    return r.clone();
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
  return { call, calls, logs };
}

const wrapper = () => new LocalKekWrapper(KEK_BYTES, "dev-1", "dev");

describe("encrypt-refund-field", () => {
  it("encrypts a UPI id after the database says the caller may save it", async () => {
    const { call, calls, logs } = setup();
    const res = await call({ return_id: RETURN, kind: "upi", value: " Ravi.K@OkHDFC " });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { enc: string; last4: string; key_id: string };
    expect(out.last4).toBe("hdfc");
    expect(out.key_id).toBe("dev-1");
    expect(out.enc).not.toContain("ravi");
    expect(unbase64(out.enc)[0]).toBe(2);
    expect(
      await decryptKycValue(
        wrapper(),
        { field: "refund_upi", sellerId: RETURN, keyId: "dev-1" },
        unbase64(out.enc),
      ),
    ).toBe("ravi.k@okhdfc");
    expect(calls[0]!.url).toContain("/rest/v1/rpc/get_return_refund_destination");
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Bearer jwt");
    expect(JSON.stringify(logs)).not.toContain("ravi");
  });
  it("encrypts a bank account number, last four digits", async () => {
    const { call } = setup();
    const res = await call({ return_id: RETURN, kind: "bank", value: "1234 5678-9012" });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { enc: string; last4: string };
    expect(out.last4).toBe("9012");
    expect(
      await decryptKycValue(
        wrapper(),
        { field: "refund_bank", sellerId: RETURN, keyId: "dev-1" },
        unbase64(out.enc),
      ),
    ).toBe("123456789012");
  });
  it("binds the field and the return: the blob does not open anywhere else", async () => {
    const { call } = setup();
    const out = (await (
      await call({ return_id: RETURN, kind: "bank", value: "123456789012" })
    ).json()) as { enc: string };
    await expect(
      decryptKycValue(
        wrapper(),
        { field: "refund_upi", sellerId: RETURN, keyId: "dev-1" },
        unbase64(out.enc),
      ),
    ).rejects.toThrow();
    await expect(
      decryptKycValue(
        wrapper(),
        { field: "refund_bank", sellerId: "12360000-0000-7000-8000-000000000002", keyId: "dev-1" },
        unbase64(out.enc),
      ),
    ).rejects.toThrow();
  });
  it("rejects malformed values without echoing them", async () => {
    const { call } = setup();
    const upi = await call({ return_id: RETURN, kind: "upi", value: "not a upi id" });
    expect(upi.status).toBe(400);
    expect(JSON.stringify(await upi.json())).not.toContain("not a upi");
    expect((await call({ return_id: RETURN, kind: "bank", value: "12ab" })).status).toBe(400);
    expect((await call({ return_id: RETURN, kind: "wallet", value: "1" })).status).toBe(400);
    expect((await call({ return_id: "nope", kind: "upi", value: "a@b" })).status).toBe(400);
    expect((await call({ return_id: RETURN, kind: "upi" })).status).toBe(400);
  });
  it("maps database refusals", async () => {
    const body = { return_id: RETURN, kind: "upi", value: "ravi@okhdfc" };
    expect((await setup({ gate: jsonRes(400, { message: "not_found" }) }).call(body)).status).toBe(
      404,
    );
    expect((await setup({ gate: jsonRes(401, {}) }).call(body)).status).toBe(401);
    expect(
      (await setup({ gate: jsonRes(400, { message: "not_authenticated" }) }).call(body)).status,
    ).toBe(401);
    expect((await setup({ gate: jsonRes(500, {}) }).call(body)).status).toBe(502);
    expect((await setup({ gate: new Error("down") }).call(body)).status).toBe(502);
  });
  it("refuses when the return does not allow a destination now", async () => {
    const body = { return_id: RETURN, kind: "upi", value: "ravi@okhdfc" };
    for (const gate of [{ applies: true, can_set: false }, { applies: false }, { applies: true }]) {
      const { call, logs } = setup({ gate: jsonRes(200, gate) });
      const res = await call(body);
      expect(res.status).toBe(409);
      expect(JSON.stringify(logs)).not.toContain("encrypted");
    }
  });
  it("needs a bearer token and POST", async () => {
    const { call } = setup();
    expect((await call({}, {})).status).toBe(401);
    expect((await call({}, { authorization: "Bearer jwt" }, "GET")).status).toBe(405);
  });
  it("refuses an oversized body", async () => {
    const { call } = setup();
    const res = await call({ return_id: RETURN, kind: "upi", value: "a".repeat(600) });
    expect(res.status).toBe(413);
  });
  it("fails closed on a bad environment", async () => {
    const body = { return_id: RETURN, kind: "upi", value: "ravi@okhdfc" };
    expect((await setup({ env: { ...ENV, APP_ENV: "staging" } }).call(body)).status).toBe(500);
    expect((await setup({ env: { ...ENV, SUPABASE_ANON_KEY: "" } }).call(body)).status).toBe(500);
    const noKey: Record<string, string> = { ...ENV };
    delete noKey["KYC_KEK_BASE64"];
    expect((await setup({ env: noKey }).call(body)).status).toBe(500);
    // production refuses a local key
    expect((await setup({ env: { ...ENV, APP_ENV: "prod" } }).call(body)).status).toBe(500);
  });
});
