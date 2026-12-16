// Key wrapping for KYC fields (PAN, bank account number): docs/RAZORPAY-PLAN.md F2, slice S4a; docs/runbooks/kms-setup.md.
// Plain fetch + Web Crypto, NO AWS SDK, NO dependency; the same file runs in Deno (Edge Functions) and Node (tests).
//
// A KeyWrapper wraps and unwraps ONE 32-byte data key (DEK). The KYC value itself is encrypted locally with the DEK (kyc-envelope.ts);
// only the DEK goes to the key store. Two implementations:
//   LocalKekWrapper  AES-256-GCM under a key-encryption key (KEK) held in an env var. DEV AND TEST ONLY: the constructor refuses any
//                    other APP_ENV, so production cannot even build one.
//   AwsKmsWrapper    AWS KMS Encrypt / Decrypt (JSON API over fetch, SigV4 in aws-sigv4.ts) of the DEK, with an EncryptionContext.
//
// WHY Encrypt/Decrypt OF A LOCALLY MADE DEK AND NOT GenerateDataKey (decision, logged in DBSCHEMA C-173):
//   * the interface stays wrap(dek) / unwrap(blob), identical for the local wrapper, so one envelope code path is tested in both modes;
//   * the browser-facing encrypt-kyc-field then needs only kms:Encrypt, which cannot reveal anything, while the decrypt side holds
//     kms:Decrypt under a DIFFERENT IAM principal (two env pairs below). GenerateDataKey would hand the encrypt side a broader grant.
//   * a 32-byte DEK is far below the 4096-byte Encrypt limit [V]. The DEK comes from crypto.getRandomValues (the platform CSPRNG).
//
// AWS facts used [V = read in the official docs on 2026-12-16, U = not verified]:
//   [V] https://docs.aws.amazon.com/kms/latest/APIReference/API_Encrypt.html : POST /, X-Amz-Target TrentService.Encrypt, content type
//       application/x-amz-json-1.1, body {KeyId, Plaintext (base64, 1..4096 bytes), EncryptionContext}, response {CiphertextBlob (base64,
//       up to 6144 bytes), KeyId (ARN), EncryptionAlgorithm}; permission kms:Encrypt.
//   [V] API_Decrypt.html : body {CiphertextBlob, EncryptionContext, KeyId}; with KeyId set, KMS uses only that key and a blob made under
//       another key fails with IncorrectKeyException; a different EncryptionContext fails with InvalidCiphertextException (case-sensitive
//       exact match); response {Plaintext, KeyId, KeyMaterialId}; permission kms:Decrypt.
//   [V] The EncryptionContext may appear in plaintext in CloudTrail: it holds only the field name, the seller id and a constant. Never a value.
//   [V] Errors arrive as JSON with a "__type" member (e.g. "InvalidCiphertextException"); [U] the exact JSON error shape for every
//       failure (the code reads __type, or the "x-amzn-errortype" header, and keeps ONLY that, never a message).
//   [U] Endpoint form https://kms.<region>.amazonaws.com/ (standard partition; FIPS and China endpoints are not supported here).
//   [U] No live call has ever been made by this code. The tests inject a fake fetch.
//
// Nothing here logs. Errors carry a fixed code and (for AWS) the public error type, never a blob, a key, a header or an AWS message.

import { signRequest, type AwsCredentials } from "./aws-sigv4.ts";

const enc = new TextEncoder();

export interface WrapContext {
  /** "pan" or "bank_account". */
  field: string;
  /** The seller the value belongs to: a blob copied onto another seller's row cannot be unwrapped. */
  sellerId: string;
}

export interface KeyWrapper {
  /** Label stored beside every ciphertext (pan_key_id / account_key_id). Letters, digits, . _ - only (the RPCs enforce this shape). */
  readonly keyId: string;
  readonly kind: "local" | "aws-kms";
  wrap(dek: Uint8Array, ctx: WrapContext): Promise<Uint8Array>;
  unwrap(blob: Uint8Array, ctx: WrapContext): Promise<Uint8Array>;
}

export type KmsErrorCode =
  | "not_permitted" // this wrapper was built for the other role
  | "kms_unreachable" // network failure or timeout
  | "kms_rejected" // AWS answered with an error (awsType says which)
  | "kms_bad_response" // AWS answered 200 with something unusable
  | "unwrap_failed"; // local wrap: wrong key, wrong context or tampered blob

export class KmsError extends Error {
  constructor(
    readonly code: KmsErrorCode,
    /** AWS error type such as "AccessDeniedException" (public), else null. */
    readonly awsType: string | null = null,
    readonly status: number | null = null,
  ) {
    super(`kms ${code}${awsType ? " " + awsType : ""}`);
    this.name = "KmsError";
  }
}

/** The exact bytes bound as associated data (local wrapper, data encryption). */
export function contextAad(ctx: WrapContext): Uint8Array {
  return enc.encode(`korza-kyc-v2|field=${ctx.field}|seller=${ctx.sellerId}`);
}

function awsContext(ctx: WrapContext): Record<string, string> {
  return { field: ctx.field, seller_id: ctx.sellerId, purpose: "kyc_field" };
}

function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Local wrapper (dev and test only)
// ---------------------------------------------------------------------------------------------------------------------------------
export class LocalKekWrapper implements KeyWrapper {
  readonly kind = "local" as const;
  constructor(
    private readonly kek: Uint8Array,
    readonly keyId: string,
    appEnv: string,
  ) {
    if (appEnv !== "dev" && appEnv !== "test") {
      throw new KmsError("not_permitted"); // production must never hold a KEK
    }
    if (kek.length !== 32) throw new KmsError("not_permitted");
  }

  private key(usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
    return crypto.subtle.importKey("raw", this.kek as BufferSource, "AES-GCM", false, [usage]);
  }

  async wrap(dek: Uint8Array, ctx: WrapContext): Promise<Uint8Array> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: contextAad(ctx) as BufferSource },
        await this.key("encrypt"),
        dek as BufferSource,
      ),
    );
    const out = new Uint8Array(12 + ct.length);
    out.set(iv, 0);
    out.set(ct, 12);
    return out;
  }

  async unwrap(blob: Uint8Array, ctx: WrapContext): Promise<Uint8Array> {
    if (blob.length !== 12 + 32 + 16) throw new KmsError("unwrap_failed");
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: blob.slice(0, 12),
            additionalData: contextAad(ctx) as BufferSource,
          },
          await this.key("decrypt"),
          blob.slice(12),
        ),
      );
    } catch {
      throw new KmsError("unwrap_failed"); // fixed message: never the blob, never the cause
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// AWS KMS wrapper
// ---------------------------------------------------------------------------------------------------------------------------------
export type KmsRole = "encrypt" | "decrypt";

export interface AwsKmsOptions {
  /** Which single operation this wrapper may perform (two IAM principals, two credential pairs). */
  role: KmsRole;
  /** KMS key id, key ARN, alias name or alias ARN, sent as KeyId. */
  kmsKeyId: string;
  /** Label stored beside the ciphertext, e.g. "kms-prod-1". */
  label: string;
  region: string;
  credentials: AwsCredentials;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export class AwsKmsWrapper implements KeyWrapper {
  readonly kind = "aws-kms" as const;
  readonly keyId: string;
  private readonly doFetch: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly o: AwsKmsOptions) {
    this.keyId = o.label;
    this.doFetch = o.fetch ?? fetch;
    this.now = o.now ?? (() => new Date());
  }

  private async call(
    target: "Encrypt" | "Decrypt",
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const body = JSON.stringify(payload);
    const url = `https://kms.${this.o.region}.amazonaws.com/`;
    const headers = await signRequest({
      method: "POST",
      url,
      headers: {
        "content-type": "application/x-amz-json-1.1",
        "x-amz-target": `TrentService.${target}`,
      },
      body,
      region: this.o.region,
      service: "kms",
      credentials: this.o.credentials,
      now: this.now(),
    });
    let res: Response;
    try {
      res = await this.doFetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 5000),
      });
    } catch {
      throw new KmsError("kms_unreachable");
    }
    let json: Record<string, unknown> | null = null;
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const raw =
        (typeof json?.__type === "string" ? json.__type : res.headers.get("x-amzn-errortype")) ??
        "";
      const type = raw.split("#").pop()!.split(":")[0]!;
      throw new KmsError("kms_rejected", /^[A-Za-z]{1,64}$/.test(type) ? type : null, res.status);
    }
    if (!json || typeof json !== "object") throw new KmsError("kms_bad_response", null, res.status);
    return json;
  }

  async wrap(dek: Uint8Array, ctx: WrapContext): Promise<Uint8Array> {
    if (this.o.role !== "encrypt") throw new KmsError("not_permitted");
    const out = await this.call("Encrypt", {
      KeyId: this.o.kmsKeyId,
      Plaintext: b64encode(dek),
      EncryptionContext: awsContext(ctx),
    });
    const blob = typeof out.CiphertextBlob === "string" ? b64decode(out.CiphertextBlob) : null;
    if (!blob || blob.length === 0 || blob.length > 6144) throw new KmsError("kms_bad_response");
    return blob;
  }

  async unwrap(blob: Uint8Array, ctx: WrapContext): Promise<Uint8Array> {
    if (this.o.role !== "decrypt") throw new KmsError("not_permitted");
    const out = await this.call("Decrypt", {
      KeyId: this.o.kmsKeyId, // with KeyId set, KMS refuses a blob made under another key [V]
      CiphertextBlob: b64encode(blob),
      EncryptionContext: awsContext(ctx),
    });
    const dek = typeof out.Plaintext === "string" ? b64decode(out.Plaintext) : null;
    if (!dek || dek.length !== 32) throw new KmsError("kms_bad_response");
    return dek;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Environment contract (names only; no value is ever printed)
// ---------------------------------------------------------------------------------------------------------------------------------
//   APP_ENV                                 dev | test | prod. Anything else (or nothing) is refused.
//   KYC_KMS_KEY_ID                          KMS key id / ARN / alias. Present => AWS KMS is used. REQUIRED when APP_ENV=prod.
//   KYC_KMS_KEY_LABEL                       label stored beside ciphertext, shape ^kms-[A-Za-z0-9._-]{1,58}$ (the RPCs allow no colon or slash)
//   KYC_KMS_REGION                          e.g. ap-south-1
//   KYC_KMS_ENCRYPT_ACCESS_KEY_ID / KYC_KMS_ENCRYPT_SECRET_ACCESS_KEY [/ KYC_KMS_ENCRYPT_SESSION_TOKEN]   encrypt-kyc-field only
//   KYC_KMS_DECRYPT_ACCESS_KEY_ID / KYC_KMS_DECRYPT_SECRET_ACCESS_KEY [/ KYC_KMS_DECRYPT_SESSION_TOKEN]   razorpay-link-seller only
//   KYC_KEK_BASE64, KYC_KEK_ID              DEV/TEST local key (32 bytes base64, label). With APP_ENV=prod their mere presence is refused.
// Edge Function secrets are project-wide in Supabase, so the two credential pairs have different NAMES and each function reads only its own.
const KEY_ID_RE =
  /^(arn:aws:kms:[a-z0-9-]+:[0-9]{12}:(key|alias)\/[A-Za-z0-9/_-]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|alias\/[A-Za-z0-9/_-]+)$/;
const LABEL_RE = /^kms-[A-Za-z0-9._-]{1,58}$/;
const REGION_RE = /^[a-z]{2}(-[a-z]+)+-[0-9]$/;
const LOCAL_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export interface LoadedWrapper {
  wrapper: KeyWrapper;
  /** v1 envelopes (dev KEK) may be read only when this is set, which happens only for APP_ENV dev or test. */
  legacyKek?: Uint8Array;
  appEnv: "dev" | "test" | "prod";
}

export function loadKeyWrapper(
  env: Record<string, string | undefined>,
  role: KmsRole,
  deps: { fetch?: typeof fetch; now?: () => Date } = {},
): LoadedWrapper | { error: string } {
  const appEnv = (env.APP_ENV ?? "").trim();
  if (appEnv !== "dev" && appEnv !== "test" && appEnv !== "prod")
    return { error: "APP_ENV must be dev, test or prod" };
  const kmsKeyId = (env.KYC_KMS_KEY_ID ?? "").trim();
  const kekB64 = (env.KYC_KEK_BASE64 ?? "").trim();

  if (appEnv === "prod" && kekB64 !== "")
    return {
      error:
        "KYC_KEK_BASE64 must not be set when APP_ENV is prod (a production KEK never lives in an environment variable)",
    };

  if (kmsKeyId !== "") {
    if (!KEY_ID_RE.test(kmsKeyId)) return { error: "KYC_KMS_KEY_ID has a bad shape" };
    const label = (env.KYC_KMS_KEY_LABEL ?? "").trim();
    if (!LABEL_RE.test(label)) return { error: "KYC_KMS_KEY_LABEL must look like kms-prod-1" };
    const region = (env.KYC_KMS_REGION ?? "").trim();
    if (!REGION_RE.test(region)) return { error: "KYC_KMS_REGION is missing or has a bad shape" };
    const P = role === "encrypt" ? "KYC_KMS_ENCRYPT_" : "KYC_KMS_DECRYPT_";
    const accessKeyId = (env[`${P}ACCESS_KEY_ID`] ?? "").trim();
    const secretAccessKey = (env[`${P}SECRET_ACCESS_KEY`] ?? "").trim();
    if (!/^[A-Z0-9]{16,128}$/.test(accessKeyId))
      return { error: `${P}ACCESS_KEY_ID is missing or has a bad shape` };
    if (secretAccessKey.length < 20) return { error: `${P}SECRET_ACCESS_KEY is missing` };
    const sessionToken = (env[`${P}SESSION_TOKEN`] ?? "").trim() || undefined;
    const wrapper = new AwsKmsWrapper({
      role,
      kmsKeyId,
      label,
      region,
      credentials: { accessKeyId, secretAccessKey, sessionToken },
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    });
    const legacy = appEnv !== "prod" && kekB64 !== "" ? b64decode(kekB64) : null;
    return { wrapper, appEnv, ...(legacy && legacy.length === 32 ? { legacyKek: legacy } : {}) };
  }

  if (appEnv === "prod") return { error: "KYC_KMS_KEY_ID is required when APP_ENV is prod" };
  const kek = b64decode(kekB64);
  if (!kek || kek.length !== 32) return { error: "KYC_KEK_BASE64 must be 32 bytes, base64" };
  const kekId = (env.KYC_KEK_ID ?? "dev-1").trim();
  if (!LOCAL_ID_RE.test(kekId)) return { error: "KYC_KEK_ID has a bad shape" };
  return { wrapper: new LocalKekWrapper(kek, kekId, appEnv), legacyKek: kek, appEnv };
}
