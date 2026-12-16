// Envelope encryption for KYC fields (PAN, bank account number): AES-256-GCM, a fresh 32-byte data key (DEK) per value, the DEK wrapped
// by a KeyWrapper (kms.ts). DBSCHEMA C-173 (v2), C-41 (v1).
//
// v2 blob (then base64):  0x02 | wrappedLen (u16, big endian) | wrappedDek | iv (12) | ciphertext+tag
//   * wrappedDek is opaque to this file: an AWS KMS CiphertextBlob, or the local wrapper's iv+AES-GCM text.
//   * the value is encrypted with additional data = contextAad(field, seller): a blob cannot be replayed as another field or another seller.
//   * the key label (seller.pan_key_id / seller_bank_account.account_key_id) is stored beside the blob and checked on decrypt.
// v1 blob (dev KEK only): 0x01 | wrapIv(12) | wrappedDek(48) | iv(12) | ciphertext+tag, additional data = the field name. It can be READ only
//   when the caller passes legacyKek, which loadKeyWrapper does for APP_ENV dev or test and never for prod. Nothing writes v1 any more
//   (encryptLegacyV1 stays for the old tests and for building fixtures).
//
// Errors are KycCryptoError with a fixed code and message. They never contain the blob, the value, a key or a cause message.
// No logging here.

import { contextAad, KmsError, type KeyWrapper, type WrapContext } from "./kms.ts";

const enc = new TextEncoder();
const dec = new TextDecoder();

export type KycCryptoCode =
  | "bad_blob" // too short, bad lengths
  | "unsupported_version" // unknown version byte, or v1 where v1 may not be read
  | "key_mismatch" // the stored key label is not the wrapper's
  | "decrypt_failed"; // wrong context, tampered data, wrong key

export class KycCryptoError extends Error {
  constructor(readonly code: KycCryptoCode) {
    super(`kyc crypto ${code}`);
    this.name = "KycCryptoError";
  }
}

const VERSION_2 = 2;
const MAX_WRAPPED = 2048;

async function aesKey(raw: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, [usage]);
}

export async function encryptKycValue(
  wrapper: KeyWrapper,
  ctx: WrapContext,
  value: string,
): Promise<Uint8Array> {
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: contextAad(ctx) as BufferSource },
      await aesKey(dek, "encrypt"),
      enc.encode(value),
    ),
  );
  const wrapped = await wrapper.wrap(dek, ctx);
  dek.fill(0);
  if (wrapped.length === 0 || wrapped.length > MAX_WRAPPED) throw new KycCryptoError("bad_blob");
  const out = new Uint8Array(3 + wrapped.length + 12 + ct.length);
  out[0] = VERSION_2;
  out[1] = wrapped.length >> 8;
  out[2] = wrapped.length & 0xff;
  out.set(wrapped, 3);
  out.set(iv, 3 + wrapped.length);
  out.set(ct, 15 + wrapped.length);
  return out;
}

export interface DecryptContext extends WrapContext {
  /** The key label stored beside the blob. */
  keyId: string;
}

export async function decryptKycValue(
  wrapper: KeyWrapper,
  ctx: DecryptContext,
  blob: Uint8Array,
  opts: { legacyKek?: Uint8Array | undefined } = {},
): Promise<string> {
  if (blob.length < 1) throw new KycCryptoError("bad_blob");
  if (blob[0] === 1) {
    if (!opts.legacyKek) throw new KycCryptoError("unsupported_version");
    return decryptLegacyV1(opts.legacyKek, ctx.field, blob);
  }
  if (blob[0] !== VERSION_2) throw new KycCryptoError("unsupported_version");
  if (ctx.keyId !== wrapper.keyId) throw new KycCryptoError("key_mismatch");
  if (blob.length < 3 + 1 + 12 + 16) throw new KycCryptoError("bad_blob");
  const wlen = (blob[1]! << 8) | blob[2]!;
  if (wlen === 0 || wlen > MAX_WRAPPED || blob.length < 3 + wlen + 12 + 16)
    throw new KycCryptoError("bad_blob");
  const wrapped = blob.slice(3, 3 + wlen);
  const iv = blob.slice(3 + wlen, 15 + wlen);
  const ct = blob.slice(15 + wlen);
  let dek: Uint8Array;
  try {
    dek = await wrapper.unwrap(wrapped, ctx);
  } catch (e) {
    if (e instanceof KmsError) throw e; // already safe: a fixed code and a public AWS error type
    throw new KycCryptoError("decrypt_failed");
  }
  try {
    return dec.decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: contextAad(ctx) as BufferSource },
        await aesKey(dek, "decrypt"),
        ct,
      ),
    );
  } catch {
    throw new KycCryptoError("decrypt_failed");
  } finally {
    dek.fill(0);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// v1 (dev KEK), kept for the rows already on hosted dev and for the old tests
// ---------------------------------------------------------------------------------------------------------------------------------
export async function encryptLegacyV1(
  kek: Uint8Array,
  field: string,
  value: string,
): Promise<Uint8Array> {
  const dek = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const aad = enc.encode(field);
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      await aesKey(dek, "encrypt"),
      enc.encode(value),
    ),
  );
  const wrapped = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: wrapIv, additionalData: aad },
      await aesKey(kek, "encrypt"),
      dek,
    ),
  );
  const out = new Uint8Array(1 + 12 + wrapped.length + 12 + ct.length);
  out[0] = 1;
  out.set(wrapIv, 1);
  out.set(wrapped, 13);
  out.set(iv, 13 + wrapped.length);
  out.set(ct, 25 + wrapped.length);
  return out;
}

export async function decryptLegacyV1(
  kek: Uint8Array,
  field: string,
  blob: Uint8Array,
): Promise<string> {
  if (blob[0] !== 1) throw new KycCryptoError("unsupported_version");
  if (blob.length < 73 + 16) throw new KycCryptoError("bad_blob");
  const aad = enc.encode(field);
  try {
    const dek = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: blob.slice(1, 13), additionalData: aad },
        await aesKey(kek, "decrypt"),
        blob.slice(13, 61),
      ),
    );
    return dec.decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: blob.slice(61, 73), additionalData: aad },
        await aesKey(dek, "decrypt"),
        blob.slice(73),
      ),
    );
  } catch {
    throw new KycCryptoError("decrypt_failed");
  }
}
