import { describe, expect, it, vi } from "vitest";
import { decodeBase64, encodeBase64 } from "./config.ts";
import { decryptField, encryptField } from "./crypto.ts";
import { decryptKycValue } from "../_shared/kyc-envelope.ts";
import { LocalKekWrapper } from "../_shared/kms.ts";
import { createHandler } from "./handler.ts";

const KEK = encodeBase64(new Uint8Array(32).fill(7));
const SELLER = "b4800000-0000-7000-8000-0000000000a1";
const ENV = {
  APP_ENV: "dev",
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_ANON_KEY: "anon-key",
  ALLOWED_ORIGINS: "https://seller.example.com",
  KYC_KEK_BASE64: KEK,
};
const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(
  opts: { env?: Record<string, string>; app?: Response | Error; gate?: Response | Error } = {},
) {
  const logs: Record<string, unknown>[] = [];
  const calls: { url: string; init?: RequestInit | undefined }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    if (String(input).includes("can_change_bank_account")) {
      const g = opts.gate ?? jsonRes(200, false);
      if (g instanceof Error) throw g;
      return g.clone();
    }
    const r = opts.app ?? jsonRes(200, { can_edit: true });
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

describe("crypto", () => {
  it("round-trips and binds the field name", async () => {
    const kek = decodeBase64(KEK)!;
    const blob = await encryptField(kek, "pan", "ABCDE1234F");
    expect(await decryptField(kek, "pan", blob)).toBe("ABCDE1234F");
    await expect(decryptField(kek, "bank_account", blob)).rejects.toThrow();
    const other = new Uint8Array(32).fill(9);
    await expect(decryptField(other, "pan", blob)).rejects.toThrow();
  });
  it("uses a fresh key and iv each time", async () => {
    const kek = decodeBase64(KEK)!;
    const a = encodeBase64(await encryptField(kek, "pan", "ABCDE1234F"));
    const b = encodeBase64(await encryptField(kek, "pan", "ABCDE1234F"));
    expect(a).not.toBe(b);
  });
});

describe("encrypt-kyc-field", () => {
  it("encrypts a PAN after the database says the caller may edit", async () => {
    const { call, calls, logs } = setup();
    const res = await call({ seller_id: SELLER, field: "pan", value: " abcde1234f " });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { enc: string; last4: string; key_id: string };
    expect(out.last4).toBe("234F");
    expect(out.key_id).toBe("dev-1");
    expect(out.enc).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(out.enc).not.toContain("ABCDE");
    expect(decodeBase64(out.enc)![0]).toBe(2); // new values are v2 envelopes
    expect(
      await decryptKycValue(
        new LocalKekWrapper(decodeBase64(KEK)!, "dev-1", "dev"),
        { field: "pan", sellerId: SELLER, keyId: "dev-1" },
        decodeBase64(out.enc)!,
      ),
    ).toBe("ABCDE1234F");
    expect((calls[0]!.init!.headers as Record<string, string>).authorization).toBe("Bearer jwt");
    expect(JSON.stringify(logs)).not.toContain("ABCDE1234F");
  });
  it("encrypts a bank account number, last four digits", async () => {
    const { call } = setup();
    const res = await call({ seller_id: SELLER, field: "bank_account", value: "1234 5678 9012" });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { enc: string; last4: string };
    expect(out.last4).toBe("9012");
    expect(
      await decryptKycValue(
        new LocalKekWrapper(decodeBase64(KEK)!, "dev-1", "dev"),
        { field: "bank_account", sellerId: SELLER, keyId: "dev-1" },
        decodeBase64(out.enc)!,
      ),
    ).toBe("123456789012");
  });
  it("rejects malformed values without echoing them", async () => {
    const { call } = setup();
    const pan = await call({ seller_id: SELLER, field: "pan", value: "NOTAPAN123" });
    expect(pan.status).toBe(400);
    expect(JSON.stringify(await pan.json())).not.toContain("NOTAPAN");
    expect((await call({ seller_id: SELLER, field: "bank_account", value: "12ab" })).status).toBe(
      400,
    );
    expect((await call({ seller_id: SELLER, field: "aadhaar", value: "1" })).status).toBe(400);
    expect((await call({ seller_id: "nope", field: "pan", value: "ABCDE1234F" })).status).toBe(400);
  });
  it("maps database refusals", async () => {
    expect(
      (
        await setup({ app: jsonRes(400, { message: "not_found" }) }).call({
          seller_id: SELLER,
          field: "pan",
          value: "ABCDE1234F",
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await setup({ app: jsonRes(401, {}) }).call({
          seller_id: SELLER,
          field: "pan",
          value: "ABCDE1234F",
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await setup({ app: jsonRes(200, { can_edit: false }) }).call({
          seller_id: SELLER,
          field: "pan",
          value: "ABCDE1234F",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await setup({ app: new Error("down") }).call({
          seller_id: SELLER,
          field: "pan",
          value: "ABCDE1234F",
        })
      ).status,
    ).toBe(502);
  });
  it("401 without a bearer token", async () => {
    expect(
      (await setup().call({ seller_id: SELLER, field: "pan", value: "ABCDE1234F" }, {})).status,
    ).toBe(401);
  });
  it("refuses outside dev or test, and with a bad key", async () => {
    for (const env of [
      { ...ENV, APP_ENV: "production" },
      { ...ENV, APP_ENV: "" },
      { ...ENV, KYC_KEK_BASE64: "c2hvcnQ=" },
      { ...ENV, KYC_KEK_BASE64: "" },
    ]) {
      expect(
        (await setup({ env }).call({ seller_id: SELLER, field: "pan", value: "ABCDE1234F" }))
          .status,
      ).toBe(500);
    }
  });
  it("allows the headers supabase-js sends from a browser (apikey, x-client-info)", async () => {
    const { call } = setup();
    const allowed =
      (await call(undefined, { origin: "https://seller.example.com" }, "OPTIONS")).headers.get(
        "access-control-allow-headers",
      ) ?? "";
    for (const h of ["authorization", "content-type", "apikey", "x-client-info"])
      expect(allowed).toContain(h);
  });
  it("answers preflight only for allowed origins", async () => {
    const { call } = setup();
    expect(
      (await call(undefined, { origin: "https://seller.example.com" }, "OPTIONS")).headers.get(
        "access-control-allow-origin",
      ),
    ).toBe("https://seller.example.com");
    expect(
      (await call(undefined, { origin: "https://evil.example.com" }, "OPTIONS")).headers.get(
        "access-control-allow-origin",
      ),
    ).toBeNull();
  });

  describe("bank change for an approved seller (migration 0080)", () => {
    const bank = { seller_id: SELLER, field: "bank_account", value: "123456789012" };
    it("encrypts a bank account when the application is closed but the database allows the change", async () => {
      const t = setup({ app: jsonRes(200, { can_edit: false }), gate: jsonRes(200, true) });
      const r = await t.call(bank);
      expect(r.status).toBe(200);
      expect(((await r.json()) as { last4: string }).last4).toBe("9012");
      expect(t.calls.some((c) => c.url.includes("can_change_bank_account"))).toBe(true);
    });
    it("refuses when the database says no", async () => {
      expect(
        (
          await setup({ app: jsonRes(200, { can_edit: false }), gate: jsonRes(200, false) }).call(
            bank,
          )
        ).status,
      ).toBe(409);
    });
    it("refuses when the gate call fails or is unreachable", async () => {
      expect(
        (
          await setup({
            app: jsonRes(200, { can_edit: false }),
            gate: jsonRes(400, { message: "forbidden" }),
          }).call(bank)
        ).status,
      ).toBe(409);
      expect(
        (
          await setup({ app: jsonRes(200, { can_edit: false }), gate: new Error("down") }).call(
            bank,
          )
        ).status,
      ).toBe(502);
    });
    it("never asks the gate for a PAN: a closed application stays closed", async () => {
      const t = setup({ app: jsonRes(200, { can_edit: false }), gate: jsonRes(200, true) });
      expect((await t.call({ seller_id: SELLER, field: "pan", value: "ABCDE1234F" })).status).toBe(
        409,
      );
      expect(t.calls.some((c) => c.url.includes("can_change_bank_account"))).toBe(false);
    });
    it("does not ask the gate when the application is open", async () => {
      const t = setup({ gate: jsonRes(200, false) });
      expect((await t.call(bank)).status).toBe(200);
      expect(t.calls.some((c) => c.url.includes("can_change_bank_account"))).toBe(false);
    });
  });
});

describe("encrypt-kyc-field in production mode (AWS KMS, fake)", () => {
  const PROD = {
    APP_ENV: "prod",
    SUPABASE_URL: "https://proj.supabase.co",
    SUPABASE_ANON_KEY: "anon-key",
    ALLOWED_ORIGINS: "https://seller.example.com",
    KYC_KMS_KEY_ID: "arn:aws:kms:ap-south-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab",
    KYC_KMS_KEY_LABEL: "kms-prod-1",
    KYC_KMS_REGION: "ap-south-1",
    KYC_KMS_ENCRYPT_ACCESS_KEY_ID: "AKIAEXAMPLE0000000",
    KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY: "secret-secret-secret-secret-1234",
  };
  const callWith = async (env: Record<string, string>) => {
    const kmsCalls: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://kms.")) {
        kmsCalls.push(String((init!.headers as Record<string, string>)["x-amz-target"]));
        return jsonRes(200, {
          CiphertextBlob: btoa("opaque-wrapped-dek"),
          KeyId: "arn",
          EncryptionAlgorithm: "SYMMETRIC_DEFAULT",
        });
      }
      return jsonRes(200, { can_edit: true });
    });
    const handle = createHandler({
      getEnv: () => env,
      fetch: fetchMock as unknown as typeof fetch,
      log: () => undefined,
      newRequestId: () => "r",
    });
    const res = await handle(
      new Request("https://fn.example.com/", {
        method: "POST",
        headers: { authorization: "Bearer jwt" },
        body: JSON.stringify({ seller_id: SELLER, field: "pan", value: "ABCDE1234F" }),
      }),
    );
    return { res, kmsCalls };
  };
  it("wraps the data key with KMS Encrypt and stores the KMS key label", async () => {
    const { res, kmsCalls } = await callWith(PROD);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { key_id: string; enc: string };
    expect(out.key_id).toBe("kms-prod-1");
    expect(decodeBase64(out.enc)![0]).toBe(2);
    expect(kmsCalls).toEqual(["TrentService.Encrypt"]);
  });
  it("refuses to start in production without KMS, or with a KEK in the environment", async () => {
    expect((await callWith({ ...PROD, KYC_KMS_KEY_ID: "" })).res.status).toBe(500);
    expect((await callWith({ ...PROD, KYC_KEK_BASE64: KEK })).res.status).toBe(500);
    expect((await callWith({ ...PROD, KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY: "" })).res.status).toBe(
      500,
    );
  });
});
