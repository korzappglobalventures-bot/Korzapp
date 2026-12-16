import { describe, expect, it, vi } from "vitest";
import { createFakeKms } from "./fake-kms.ts";
import {
  decryptKycValue,
  encryptKycValue,
  encryptLegacyV1,
  KycCryptoError,
} from "./kyc-envelope.ts";
import { AwsKmsWrapper, KmsError, LocalKekWrapper, loadKeyWrapper } from "./kms.ts";

const SELLER = "b4800000-0000-7000-8000-0000000000a1";
const OTHER = "b4800000-0000-7000-8000-0000000000a2";
const CREDS = {
  accessKeyId: "AKIAEXAMPLE0000000",
  secretAccessKey: "secret-secret-secret-secret-1234",
};
const PAN = "ABCDE1234F";

function awsPair(fake = createFakeKms()) {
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

describe("AwsKmsWrapper with a fake KMS", () => {
  it("round-trips a value; the plain value never leaves the process", async () => {
    const { fake, enc, dec } = awsPair();
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    expect(blob[0]).toBe(2);
    expect(
      await decryptKycValue(dec, { field: "pan", sellerId: SELLER, keyId: "kms-test-1" }, blob),
    ).toBe(PAN);
    expect(fake.calls.map((c) => c.target)).toEqual([
      "TrentService.Encrypt",
      "TrentService.Decrypt",
    ]);
    // only the 32-byte DEK is sent to KMS, with the context; never the PAN
    expect(JSON.stringify(fake.calls)).not.toContain(PAN);
    expect(fake.calls[0]!.body.EncryptionContext).toEqual({
      field: "pan",
      seller_id: SELLER,
      purpose: "kyc_field",
    });
    expect(fake.calls[1]!.body.KeyId).toBe(fake.keyArn);
    expect(fake.calls[0]!.url).toBe("https://kms.ap-south-1.amazonaws.com/");
    expect(fake.calls[0]!.headers["content-type"]).toBe("application/x-amz-json-1.1");
  });

  it("binds the field and the seller: a PAN blob cannot be opened as a bank account or for another seller", async () => {
    const { enc, dec } = awsPair();
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    await expect(
      decryptKycValue(dec, { field: "bank_account", sellerId: SELLER, keyId: "kms-test-1" }, blob),
    ).rejects.toBeInstanceOf(KmsError);
    await expect(
      decryptKycValue(dec, { field: "pan", sellerId: OTHER, keyId: "kms-test-1" }, blob),
    ).rejects.toBeInstanceOf(KmsError);
  });

  it("refuses a blob whose stored key label is not the wrapper's", async () => {
    const { enc, dec } = awsPair();
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    await expect(
      decryptKycValue(dec, { field: "pan", sellerId: SELLER, keyId: "kms-other" }, blob),
    ).rejects.toMatchObject({ code: "key_mismatch" });
  });

  it("the encrypt role cannot decrypt and the decrypt role cannot encrypt (client-side defence in depth)", async () => {
    const { fake, enc, dec } = awsPair();
    const blob = await encryptKycValue(enc, { field: "pan", sellerId: SELLER }, PAN);
    await expect(
      decryptKycValue(enc, { field: "pan", sellerId: SELLER, keyId: "kms-test-1" }, blob),
    ).rejects.toMatchObject({ code: "not_permitted" });
    await expect(
      encryptKycValue(dec, { field: "pan", sellerId: SELLER }, PAN),
    ).rejects.toMatchObject({ code: "not_permitted" });
    expect(fake.calls).toHaveLength(1);
  });

  it("a rejected call carries only the public AWS error type, never AWS's message", async () => {
    const fake = createFakeKms({ failWith: { status: 400, type: "AccessDeniedException" } });
    const { dec } = awsPair(fake);
    const blob = new Uint8Array([
      2,
      0,
      4,
      1,
      2,
      3,
      4,
      ...new Uint8Array(12),
      ...new Uint8Array(30),
    ]);
    const err = await decryptKycValue(
      dec,
      { field: "pan", sellerId: SELLER, keyId: "kms-test-1" },
      blob,
    ).catch((e) => e);
    expect(err).toBeInstanceOf(KmsError);
    expect(err.awsType).toBe("AccessDeniedException");
    expect(String(err.message) + JSON.stringify(err)).not.toContain("SECRET-DETAIL");
  });

  it("a network failure is kms_unreachable without the cause", async () => {
    const w = new AwsKmsWrapper({
      role: "encrypt",
      kmsKeyId: "alias/x",
      label: "kms-t",
      region: "ap-south-1",
      credentials: CREDS,
      fetch: (async () => {
        throw new Error("connect ECONNREFUSED with-secret-host");
      }) as unknown as typeof fetch,
    });
    const err = await w
      .wrap(new Uint8Array(32), { field: "pan", sellerId: SELLER })
      .catch((e) => e);
    expect(err.code).toBe("kms_unreachable");
    expect(err.message).not.toContain("with-secret-host");
  });

  it("rejects a malformed answer (wrong DEK length)", async () => {
    const w = new AwsKmsWrapper({
      role: "decrypt",
      kmsKeyId: "alias/x",
      label: "kms-t",
      region: "ap-south-1",
      credentials: CREDS,
      fetch: (async () =>
        new Response(JSON.stringify({ Plaintext: btoa("short") }), {
          status: 200,
        })) as unknown as typeof fetch,
    });
    await expect(
      w.unwrap(new Uint8Array([1, 2, 3]), { field: "pan", sellerId: SELLER }),
    ).rejects.toMatchObject({ code: "kms_bad_response" });
  });
});

describe("LocalKekWrapper and v1", () => {
  const kek = new Uint8Array(32).fill(7);
  it("refuses to exist outside dev and test", () => {
    expect(() => new LocalKekWrapper(kek, "dev-1", "prod")).toThrow(KmsError);
    expect(() => new LocalKekWrapper(kek, "dev-1", "production")).toThrow(KmsError);
    expect(() => new LocalKekWrapper(kek, "dev-1", "")).toThrow(KmsError);
  });
  it("round-trips v2 and binds context", async () => {
    const w = new LocalKekWrapper(kek, "dev-1", "dev");
    const blob = await encryptKycValue(w, { field: "pan", sellerId: SELLER }, PAN);
    expect(await decryptKycValue(w, { field: "pan", sellerId: SELLER, keyId: "dev-1" }, blob)).toBe(
      PAN,
    );
    await expect(
      decryptKycValue(w, { field: "bank_account", sellerId: SELLER, keyId: "dev-1" }, blob),
    ).rejects.toBeInstanceOf(KmsError);
    await expect(
      decryptKycValue(w, { field: "pan", sellerId: OTHER, keyId: "dev-1" }, blob),
    ).rejects.toBeInstanceOf(KmsError);
  });
  it("reads v1 only when the legacy key is passed (never in prod)", async () => {
    const w = new LocalKekWrapper(kek, "dev-1", "dev");
    const v1 = await encryptLegacyV1(kek, "pan", PAN);
    const ctx = { field: "pan", sellerId: SELLER, keyId: "dev-1" };
    await expect(decryptKycValue(w, ctx, v1)).rejects.toMatchObject({
      code: "unsupported_version",
    });
    expect(await decryptKycValue(w, ctx, v1, { legacyKek: kek })).toBe(PAN);
  });
  it("a failed unwrap or decrypt never leaks the blob, the value or the key", async () => {
    const w = new LocalKekWrapper(kek, "dev-1", "dev");
    const blob = await encryptKycValue(w, { field: "pan", sellerId: SELLER }, PAN);
    const tampered = blob.slice();
    tampered[tampered.length - 1]! ^= 1;
    const b64 = btoa(String.fromCharCode(...blob));
    for (const bad of [tampered, blob.slice(0, 20), new Uint8Array([9, 9, 9])]) {
      const err = await decryptKycValue(
        w,
        { field: "pan", sellerId: SELLER, keyId: "dev-1" },
        bad,
      ).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      const text =
        String(err.message) + JSON.stringify(err) + String(err.stack ?? "").split("\n")[0];
      expect(text).not.toContain(PAN);
      expect(text).not.toContain(b64.slice(0, 16));
      expect(text).not.toContain(btoa(String.fromCharCode(...kek)));
    }
    expect(KycCryptoError).toBeDefined();
  });
});

describe("loadKeyWrapper", () => {
  const KEK = btoa(String.fromCharCode(...new Uint8Array(32).fill(5)));
  const KMS = {
    KYC_KMS_KEY_ID: "arn:aws:kms:ap-south-1:111122223333:key/1234abcd-12ab-34cd-56ef-1234567890ab",
    KYC_KMS_KEY_LABEL: "kms-prod-1",
    KYC_KMS_REGION: "ap-south-1",
    KYC_KMS_ENCRYPT_ACCESS_KEY_ID: "AKIAEXAMPLE0000000",
    KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY: "secret-secret-secret-secret-1234",
    KYC_KMS_DECRYPT_ACCESS_KEY_ID: "AKIAEXAMPLE1111111",
    KYC_KMS_DECRYPT_SECRET_ACCESS_KEY: "secret-secret-secret-secret-5678",
  };
  it("prod requires KMS", () => {
    expect(loadKeyWrapper({ APP_ENV: "prod" }, "encrypt")).toHaveProperty("error");
    expect(loadKeyWrapper({ APP_ENV: "prod", ...KMS }, "encrypt")).toHaveProperty("wrapper");
  });
  it("prod refuses to start when a KEK exists in the environment", () => {
    const r = loadKeyWrapper({ APP_ENV: "prod", ...KMS, KYC_KEK_BASE64: KEK }, "decrypt");
    expect(r).toHaveProperty("error");
    expect(JSON.stringify(r)).not.toContain(KEK);
  });
  it("prod never offers a legacy key", () => {
    const r = loadKeyWrapper({ APP_ENV: "prod", ...KMS }, "decrypt");
    expect("legacyKek" in r).toBe(false);
  });
  it("dev uses the local KEK when no KMS key is set, KMS when one is", () => {
    const local = loadKeyWrapper({ APP_ENV: "dev", KYC_KEK_BASE64: KEK }, "encrypt");
    expect((local as { wrapper: { kind: string } }).wrapper.kind).toBe("local");
    const kms = loadKeyWrapper({ APP_ENV: "dev", KYC_KEK_BASE64: KEK, ...KMS }, "encrypt");
    expect((kms as { wrapper: { kind: string } }).wrapper.kind).toBe("aws-kms");
    expect((kms as { legacyKek?: Uint8Array }).legacyKek).toBeDefined();
  });
  it("each role reads only its own credential pair", () => {
    const encOnly = { ...KMS } as Record<string, string>;
    delete encOnly.KYC_KMS_DECRYPT_ACCESS_KEY_ID;
    expect(loadKeyWrapper({ APP_ENV: "prod", ...encOnly }, "encrypt")).toHaveProperty("wrapper");
    expect(loadKeyWrapper({ APP_ENV: "prod", ...encOnly }, "decrypt")).toHaveProperty("error");
  });
  it("rejects bad shapes and unknown APP_ENV, and names the variable, never the value", () => {
    for (const env of [
      { APP_ENV: "production", ...KMS },
      { APP_ENV: "", ...KMS },
      { APP_ENV: "prod", ...KMS, KYC_KMS_KEY_LABEL: "kms/bad" },
      { APP_ENV: "prod", ...KMS, KYC_KMS_REGION: "mars" },
      { APP_ENV: "prod", ...KMS, KYC_KMS_KEY_ID: "not a key" },
    ]) {
      const r = loadKeyWrapper(env, "encrypt") as { error?: string };
      expect(r.error).toBeTruthy();
      expect(r.error).not.toContain("secret-secret");
    }
  });
  it("makes no network call while loading", () => {
    const f = vi.fn();
    loadKeyWrapper({ APP_ENV: "prod", ...KMS }, "encrypt", { fetch: f as unknown as typeof fetch });
    expect(f).not.toHaveBeenCalled();
  });
});
