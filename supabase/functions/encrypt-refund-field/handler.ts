// encrypt-refund-field: turns a customer's UPI id or bank account number into ciphertext + key id + last four, so the plain value never reaches the
// database or a log (docs/RETURNS-COD-PLAN.md section 1, DBSCHEMA C-286). The storefront's Server Action sends the value here with the customer's
// token, gets back {enc, last4, key_id} and passes those to api.set_return_refund_destination. There is no decrypt route.
//
// Authorisation: the function asks api.get_return_refund_destination(return_id) with the CALLER's JWT and requires can_set = true, so only the
// customer who owns a cash-on-delivery return that is at the right stage gets anything encrypted. Fails closed: wrong APP_ENV, missing or bad key
// -> 500. The value is never logged and never echoed in an error.
//
// The envelope is the seller KYC one (../_shared/kyc-envelope.ts, v2): the field name (refund_upi or refund_bank) and the RETURN id are bound as
// context, so a blob copied onto another return or another field cannot be decrypted.
// Deployed with verify_jwt = true.

import { encodeBase64, loadConfig } from "./config.ts";
import { encryptKycValue, KycCryptoError } from "../_shared/kyc-envelope.ts";
import { KmsError } from "../_shared/kms.ts";

const MAX_BODY_BYTES = 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UPI = /^[a-z0-9._-]{2,64}@[a-z][a-z0-9]{1,31}$/;
const BANK_ACCOUNT = /^[0-9]{9,18}$/;

export interface Deps {
  getEnv: () => Record<string, string | undefined>;
  fetch?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
  newRequestId?: () => string;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? fetch;
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());

  return async function handle(req: Request): Promise<Response> {
    const requestId = newRequestId();
    const loaded = loadConfig(deps.getEnv(), { fetch: doFetch });
    if ("error" in loaded) {
      log({ level: "error", request_id: requestId, event: "config_invalid", detail: loaded.error });
      return json(500, { error: "server_misconfigured" });
    }
    const config = loaded;
    if (req.method !== "POST") return json(405, { error: "method_not_allowed" });

    const auth = req.headers.get("authorization") ?? "";
    if (!/^Bearer\s+\S+$/i.test(auth)) return json(401, { error: "not_authenticated" });

    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: "body_too_large" });
    let body: { return_id?: unknown; kind?: unknown; value?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return json(400, { error: "invalid_input" });
    }
    if (typeof body.return_id !== "string" || !UUID.test(body.return_id))
      return json(400, { error: "invalid_input" });
    if (body.kind !== "upi" && body.kind !== "bank") return json(400, { error: "invalid_input" });
    if (typeof body.value !== "string") return json(400, { error: "invalid_input" });
    const value =
      body.kind === "upi" ? body.value.trim().toLowerCase() : body.value.replace(/[\s-]/g, "");
    if (!(body.kind === "upi" ? UPI : BANK_ACCOUNT).test(value)) {
      return json(400, { error: body.kind === "upi" ? "invalid_upi" : "invalid_account_number" });
    }

    // The database decides whether this caller may save a destination for this return right now.
    let gate: Response;
    try {
      gate = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/get_return_refund_destination`, {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          authorization: auth,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_id: body.return_id }),
      });
    } catch {
      log({ level: "error", request_id: requestId, event: "access_unreachable" });
      return json(502, { error: "upstream_error" });
    }
    if (!gate.ok) {
      let message: string | undefined;
      try {
        message = ((await gate.json()) as { message?: string }).message;
      } catch {
        message = undefined;
      }
      if (message === "not_found") return json(404, { error: "not_found" });
      if (message === "not_authenticated" || gate.status === 401 || gate.status === 403)
        return json(401, { error: "not_authenticated" });
      log({ level: "error", request_id: requestId, event: "access_failed", status: gate.status });
      return json(502, { error: "upstream_error" });
    }
    const state = (await gate.json()) as { applies?: unknown; can_set?: unknown };
    if (state.applies !== true || state.can_set !== true)
      return json(409, { error: "not_editable" });

    let blob: Uint8Array;
    try {
      blob = await encryptKycValue(
        config.wrapper,
        { field: body.kind === "upi" ? "refund_upi" : "refund_bank", sellerId: body.return_id },
        value,
      );
    } catch (e) {
      // KmsError and KycCryptoError carry only a fixed code (and AWS's public error type): safe to log, never a value or a key.
      log({
        level: "error",
        request_id: requestId,
        event: "encrypt_failed",
        code: e instanceof KmsError || e instanceof KycCryptoError ? e.code : "unknown",
        aws_type: e instanceof KmsError ? e.awsType : null,
      });
      return json(500, { error: "encrypt_failed" });
    }
    log({
      level: "info",
      request_id: requestId,
      event: "refund_field_encrypted",
      kind: body.kind,
      return_id: body.return_id,
    });
    return json(200, {
      enc: encodeBase64(blob),
      last4: value.slice(-4),
      key_id: config.wrapper.keyId,
    });
  };
}
