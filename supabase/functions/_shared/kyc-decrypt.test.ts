import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeKms } from "./fake-kms.ts";
import { KmsError, LocalKekWrapper, AwsKmsWrapper } from "./kms.ts";
import { encryptKycValue } from "./kyc-envelope.ts";
import { decryptKycField, KycDecryptError, type DecryptRequest } from "./kyc-decrypt.ts";
import { createHandler } from "../encrypt-kyc-field/handler.ts";

const SELLER = "b4800000-0000-7000-8000-0000000000a1";
const OTHER = "b4800000-0000-7000-8000-0000000000a2";
const PAN = "ABCDE1234F";
const ACCT = "123456789012";
const CREDS = {
  accessKeyId: "AKIAEXAMPLE0000000",
  secretAccessKey: "secret-secret-secret-secret-1234",
};
const SERVICE_KEY = "service-role-key-DO-NOT-LOG";
const REQ: DecryptRequest = {
  sellerId: SELLER,
  field: "pan",
  reason: "linked_account_create",
  actorRef: "worker:link-approved-sellers",
  requestId: "req-0000-0001",
};

function kms() {
  const fake = createFakeKms();
  const base = {
    kmsKeyId: fake.keyArn,
    label: "kms-test-1",
    region: "ap-south-1",
    credentials: CREDS,
    fetch: fake.fetch,
  };
  return {
    fake,
    enc: new AwsKmsWrapper({ ...base, role: "encrypt" }),
    dec: new AwsKmsWrapper({ ...base, role: "decrypt" }),
  };
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const rpcFetch = (
  answer: () => Response,
  seen: { body?: Record<string, unknown>; headers?: Record<string, string>; url?: string } = {},
) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    seen.url = String(url);
    seen.body = JSON.parse(String(init?.body));
    seen.headers = init?.headers as Record<string, string>;
    return answer();
  }) as unknown as typeof fetch;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.restoreAllMocks());

describe("decryptKycField", () => {
  it("asks the RPC, unwraps through KMS and returns the plain value to the caller only", async () => {
    const { fake, enc, dec } = kms();
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    const seen: { body?: Record<string, unknown>; headers?: Record<string, string>; url?: string } =
      {};
    const out = await decryptKycField(
      {
        supabaseUrl: "https://proj.supabase.co/",
        serviceRoleKey: SERVICE_KEY,
        wrapper: dec,
        fetch: rpcFetch(
          () =>
            json(200, {
              granted: true,
              field: "pan",
              enc: b64(blob),
              key_id: "kms-test-1",
              last4: "234F",
            }),
          seen,
        ),
      },
      REQ,
    );
    expect(out).toEqual({ value: PAN, last4: "234F", keyId: "kms-test-1", bankAccountId: null });
    expect(seen.url).toBe("https://proj.supabase.co/rest/v1/rpc/kyc_decrypt_grant");
    expect(seen.headers!["content-profile"]).toBe("api");
    expect(seen.body).toMatchObject({
      p_seller_id: SELLER,
      p_field: "pan",
      p_reason: "linked_account_create",
      p_actor_ref: "worker:link-approved-sellers",
    });
    expect(JSON.stringify(seen.body)).not.toContain(PAN);
    expect(fake.calls.map((c) => c.target)).toEqual([
      "TrentService.Encrypt",
      "TrentService.Decrypt",
    ]);
  });

  it("a bank blob cannot be unwrapped as a PAN, nor for another seller (context binding)", async () => {
    const { enc, dec } = kms();
    const bankBlob = await encryptKycValue(enc, { field: "bank_account", sellerId: SELLER }, ACCT);
    const answer = (field: string) => () =>
      json(200, { granted: true, field, enc: b64(bankBlob), key_id: "kms-test-1", last4: "9012" });
    const e1 = await decryptKycField(
      {
        supabaseUrl: "https://p.co",
        serviceRoleKey: SERVICE_KEY,
        wrapper: dec,
        fetch: rpcFetch(answer("pan")),
      },
      REQ,
    ).catch((e) => e);
    expect(e1).toMatchObject({ code: "kms_failed" });
    const e2 = await decryptKycField(
      {
        supabaseUrl: "https://p.co",
        serviceRoleKey: SERVICE_KEY,
        wrapper: dec,
        fetch: rpcFetch(answer("bank_account")),
      },
      { ...REQ, field: "bank_account", sellerId: OTHER },
    ).catch((e) => e);
    expect(e2).toMatchObject({ code: "kms_failed" });
    const ok = await decryptKycField(
      {
        supabaseUrl: "https://p.co",
        serviceRoleKey: SERVICE_KEY,
        wrapper: dec,
        fetch: rpcFetch(answer("bank_account")),
      },
      { ...REQ, field: "bank_account" },
    );
    expect(ok.value).toBe(ACCT);
  });

  it("maps the cap, database refusals and bad grants without echoing anything", async () => {
    const { dec } = kms();
    const run = (res: Response) =>
      decryptKycField(
        {
          supabaseUrl: "https://p.co",
          serviceRoleKey: SERVICE_KEY,
          wrapper: dec,
          fetch: rpcFetch(() => res),
        },
        REQ,
      ).catch((e) => e);
    expect(await run(json(200, { granted: false, reason: "rate_limited" }))).toMatchObject({
      code: "rate_limited",
    });
    expect(await run(json(400, { code: "P0001", message: "not_found" }))).toMatchObject({
      code: "rpc_rejected",
      rpcMessage: "not_found",
    });
    expect(await run(json(400, { message: "free text with PAN ABCDE1234F inside" }))).toMatchObject(
      { code: "rpc_rejected", rpcMessage: null },
    );
    expect(await run(json(200, { granted: true }))).toMatchObject({ code: "bad_grant" });
    expect(
      await run(
        json(200, { granted: true, field: "bank_account", enc: "AAAA", key_id: "x", last4: "1" }),
      ),
    ).toMatchObject({ code: "bad_grant" });
  });

  it("refuses bad input before any call", async () => {
    const f = vi.fn();
    const deps = {
      supabaseUrl: "https://p.co",
      serviceRoleKey: SERVICE_KEY,
      wrapper: kms().dec,
      fetch: f as unknown as typeof fetch,
    };
    for (const bad of [
      { sellerId: "x" },
      { field: "aadhaar" as never },
      { reason: "Free Text With Spaces" },
      { actorRef: "!" },
      { requestId: "a" },
    ]) {
      await expect(decryptKycField(deps, { ...REQ, ...bad })).rejects.toBeInstanceOf(
        KycDecryptError,
      );
    }
    expect(f).not.toHaveBeenCalled();
  });
});

describe("no plain value reaches any logger (encrypt, decrypt, failures)", () => {
  it("spies on console.* across all paths", async () => {
    const spies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    const { enc, dec } = kms();
    const caught: unknown[] = [];

    // encrypt through the real handler with its DEFAULT logger (console.log)
    const dbFetch = (async () => json(200, { can_edit: true })) as unknown as typeof fetch;
    const handle = createHandler({
      getEnv: () => ({
        APP_ENV: "dev",
        SUPABASE_URL: "https://p.supabase.co",
        SUPABASE_ANON_KEY: "anon",
        ALLOWED_ORIGINS: "https://s.example.com",
        KYC_KEK_BASE64: b64(new Uint8Array(32).fill(3)),
      }),
      fetch: dbFetch,
      newRequestId: () => "req-1",
    });
    const call = (value: string, field = "pan") =>
      handle(
        new Request("https://f.co/", {
          method: "POST",
          headers: { authorization: "Bearer jwt" },
          body: JSON.stringify({ seller_id: SELLER, field, value }),
        }),
      );
    const okRes = await call(PAN);
    caught.push(await okRes.text());
    caught.push(await (await call("NOTAPAN1234")).text());
    caught.push(await (await call(ACCT, "bank_account")).text());

    // decrypt, success and every failure kind
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    const mk = (res: () => Response) => ({
      supabaseUrl: "https://p.co",
      serviceRoleKey: SERVICE_KEY,
      wrapper: dec,
      fetch: rpcFetch(res),
    });
    await decryptKycField(
      mk(() =>
        json(200, {
          granted: true,
          field: "pan",
          enc: b64(blob),
          key_id: "kms-test-1",
          last4: "234F",
        }),
      ),
      REQ,
    );
    for (const res of [
      () => json(200, { granted: false }),
      () => json(400, { message: "invalid_state" }),
      () =>
        json(200, {
          granted: true,
          field: "pan",
          enc: b64(blob.slice(0, 40)),
          key_id: "kms-test-1",
          last4: "234F",
        }),
      () =>
        json(200, {
          granted: true,
          field: "pan",
          enc: b64(blob),
          key_id: "kms-other",
          last4: "234F",
        }),
    ]) {
      caught.push(await decryptKycField(mk(res), REQ).catch((e) => e));
    }
    caught.push(
      await decryptKycField(
        {
          ...mk(() => json(200, {})),
          wrapper: new LocalKekWrapper(new Uint8Array(32), "dev-1", "test"),
        },
        REQ,
      ).catch((e) => e),
    );
    caught.push(new KmsError("kms_rejected", "AccessDeniedException", 403));

    const everything =
      spies.map((s) => JSON.stringify(s.mock.calls)).join("|") +
      caught
        .map((c) =>
          c instanceof Error ? c.message + JSON.stringify(c) + c.stack?.split("\n")[0] : String(c),
        )
        .join("|");
    for (const secret of [
      PAN,
      ACCT,
      "NOTAPAN1234",
      SERVICE_KEY,
      CREDS.secretAccessKey,
      b64(blob).slice(0, 24),
    ]) {
      expect(everything).not.toContain(secret);
    }
    expect(spies[0]!.mock.calls.length).toBeGreaterThan(0); // the handler did log (events only)
    expect(okRes.status).toBe(200);
  });
});
