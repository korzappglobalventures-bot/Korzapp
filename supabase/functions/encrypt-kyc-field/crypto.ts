// Envelope encryption for KYC fields (PAN, bank account number): AES-256-GCM.
// A fresh 32-byte data key (DEK) encrypts the value; the DEK is wrapped with the key-encryption key (KEK) with AES-256-GCM too.
// Blob layout (then base64): version(1) | wrapIv(12) | wrappedDek(32 + 16 tag = 48) | iv(12) | ciphertext(+16 tag).
// The KEK id is stored beside the blob (seller.pan_key_id / seller_bank_account.account_key_id), not inside it.
// The associated data binds each ciphertext to its field name, so a PAN blob cannot be replayed as a bank account number.

const VERSION = 1;
const enc = new TextEncoder();
const dec = new TextDecoder();

async function aesKey(raw: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, [usage]);
}

export async function encryptField(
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
  out[0] = VERSION;
  out.set(wrapIv, 1);
  out.set(wrapped, 13);
  out.set(iv, 13 + wrapped.length);
  out.set(ct, 25 + wrapped.length);
  return out;
}

/** Used by tests and, later, by the payout worker. The browser never gets a decrypt path. */
export async function decryptField(
  kek: Uint8Array,
  field: string,
  blob: Uint8Array,
): Promise<string> {
  if (blob[0] !== VERSION) throw new Error("unsupported blob version");
  const aad = enc.encode(field);
  const wrapIv = blob.slice(1, 13);
  const wrapped = blob.slice(13, 61);
  const iv = blob.slice(61, 73);
  const ct = blob.slice(73);
  const dek = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: wrapIv, additionalData: aad },
      await aesKey(kek, "decrypt"),
      wrapped,
    ),
  );
  return dec.decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      await aesKey(dek, "decrypt"),
      ct,
    ),
  );
}
