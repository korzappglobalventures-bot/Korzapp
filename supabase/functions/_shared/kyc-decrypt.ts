// decryptKycField: the ONE library path that turns stored KYC ciphertext back into a plain PAN or bank account number, in memory.
// docs/RAZORPAY-PLAN.md F2 (items 2 to 5), slice S4a; DBSCHEMA C-173; docs/runbooks/kyc-decrypt-threat-note.md.
//
// There is deliberately NO HTTP route that returns a plain value. The only intended caller is the Edge Function razorpay-link-seller (slice S4),
// which runs the value straight into a request to the provider and drops it.
//
// Steps:
//   1. api.kyc_decrypt_grant (service-role-only RPC, migration 0172) checks the seller state, applies the per-minute cap, writes the audit row
//      (actor, seller, field, reason, request id; NEVER a value) and returns the CIPHERTEXT and its key label.
//      A refusal for the cap is an ordinary answer {granted:false}, because a raised error would roll back the audit and alert rows.
//   2. the ciphertext is unwrapped through the decrypt-role KeyWrapper (KMS Decrypt with the seller and field in the EncryptionContext).
//   3. the value is returned to the caller and kept nowhere else.
// Errors are KycDecryptError with a fixed code. The plain value, the ciphertext, keys and AWS messages never appear in an error or a log.
// This module does not log at all.

import { decryptKycValue, KycCryptoError } from "./kyc-envelope.ts";
import { KmsError, type KeyWrapper } from "./kms.ts";

export type KycDecryptCode =
  | "invalid_input"
  | "rpc_unreachable"
  | "rpc_rejected" // the database refused (not_found, invalid_state, ...); rpcMessage carries the short error code
  | "rate_limited" // the decrypt-per-minute cap
  | "bad_grant" // the database answered with something unusable
  | "key_mismatch"
  | "kms_failed"
  | "decrypt_failed";

export class KycDecryptError extends Error {
  constructor(
    readonly code: KycDecryptCode,
    /** A short database error code such as "not_found" or "invalid_state" (never free text). */
    readonly rpcMessage: string | null = null,
  ) {
    super(`kyc decrypt ${code}${rpcMessage ? " " + rpcMessage : ""}`);
    this.name = "KycDecryptError";
  }
}

export interface DecryptDeps {
  supabaseUrl: string;
  /** The service-role key. Passed in by the caller, never read from the environment here, never logged. */
  serviceRoleKey: string;
  wrapper: KeyWrapper;
  /** Set only for dev and test (kms.ts loadKeyWrapper); lets v1 dev rows be read. */
  legacyKek?: Uint8Array | undefined;
  fetch?: typeof fetch;
}

export interface DecryptRequest {
  sellerId: string;
  field: "pan" | "bank_account";
  /** Lower-case code naming why, e.g. "linked_account_create". Free text is refused (the database checks the same shape). */
  reason: string;
  /** Who is asking, e.g. "worker:link-approved-sellers" or "edge:razorpay-link-seller". */
  actorRef: string;
  /** The staff member behind a manual trigger, when there is one. */
  actorUser?: string;
  requestId: string;
  /** Bank only: a specific account of this seller; default is the verified primary, else the latest pending. */
  bankAccountId?: string;
}

export interface DecryptedField {
  value: string;
  last4: string;
  keyId: string;
  bankAccountId: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASON = /^[a-z][a-z0-9_]{2,47}$/;
const ACTOR = /^[a-z0-9][a-z0-9_.:-]{2,63}$/;
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

function b64decode(b64: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function decryptKycField(
  deps: DecryptDeps,
  req: DecryptRequest,
): Promise<DecryptedField> {
  if (
    !UUID.test(req.sellerId) ||
    (req.field !== "pan" && req.field !== "bank_account") ||
    !REASON.test(req.reason) ||
    !ACTOR.test(req.actorRef) ||
    !REQUEST_ID.test(req.requestId) ||
    (req.actorUser !== undefined && !UUID.test(req.actorUser)) ||
    (req.bankAccountId !== undefined && !UUID.test(req.bankAccountId))
  ) {
    throw new KycDecryptError("invalid_input");
  }
  const doFetch = deps.fetch ?? fetch;

  let res: Response;
  try {
    res = await doFetch(`${deps.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/kyc_decrypt_grant`, {
      method: "POST",
      headers: {
        apikey: deps.serviceRoleKey,
        authorization: `Bearer ${deps.serviceRoleKey}`,
        "content-type": "application/json",
        "content-profile": "api",
      },
      body: JSON.stringify({
        p_seller_id: req.sellerId,
        p_field: req.field,
        p_reason: req.reason,
        p_actor_ref: req.actorRef,
        p_request_id: req.requestId,
        p_actor_user: req.actorUser ?? null,
        p_bank_account_id: req.bankAccountId ?? null,
      }),
    });
  } catch {
    throw new KycDecryptError("rpc_unreachable");
  }
  let grant: Record<string, unknown> | null = null;
  try {
    grant = (await res.json()) as Record<string, unknown>;
  } catch {
    grant = null;
  }
  if (!res.ok) {
    const msg =
      typeof grant?.message === "string" && /^[a-z_]{3,40}$/.test(grant.message)
        ? grant.message
        : null;
    throw new KycDecryptError("rpc_rejected", msg);
  }
  if (!grant || typeof grant !== "object") throw new KycDecryptError("bad_grant");
  if (grant.granted === false) throw new KycDecryptError("rate_limited");
  if (
    grant.granted !== true ||
    typeof grant.enc !== "string" ||
    typeof grant.key_id !== "string" ||
    typeof grant.last4 !== "string" ||
    grant.field !== req.field
  ) {
    throw new KycDecryptError("bad_grant");
  }
  const blob = b64decode(grant.enc);
  if (!blob) throw new KycDecryptError("bad_grant");
  const bankAccountId = typeof grant.bank_account_id === "string" ? grant.bank_account_id : null;

  try {
    const value = await decryptKycValue(
      deps.wrapper,
      { field: req.field, sellerId: req.sellerId, keyId: grant.key_id },
      blob,
      { legacyKek: deps.legacyKek },
    );
    return { value, last4: grant.last4, keyId: grant.key_id, bankAccountId };
  } catch (e) {
    if (e instanceof KmsError)
      throw new KycDecryptError("kms_failed", e.awsType ? e.awsType.slice(0, 40) : e.code);
    if (e instanceof KycCryptoError && e.code === "key_mismatch")
      throw new KycDecryptError("key_mismatch");
    throw new KycDecryptError("decrypt_failed");
  }
}
