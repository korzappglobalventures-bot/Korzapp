// encrypt-kyc-field: turns a PAN or a bank account number into ciphertext + key id + last four, so the plain value never reaches the
// database or a log (docs/SELLER-ONBOARDING.md section 1, DBSCHEMA C-41). The browser sends the value here over TLS, gets back
// {enc, last4, key_id} and passes those to api.update_seller_application. There is no decrypt route.
//
// Authorisation: the function asks api.get_my_application(seller_id) with the CALLER's JWT and requires can_edit = true, so only the owner
// or the creating agent (AAL2) of an application that is still editable gets anything encrypted. Fails closed: wrong APP_ENV, missing or
// bad key -> 500. The value is never logged and never echoed in an error.
//
// Deployed with verify_jwt = true.

import { encodeBase64, loadConfig, type Config } from "./config.ts";
import { encryptKycValue, KycCryptoError } from "../_shared/kyc-envelope.ts";
import { KmsError } from "../_shared/kms.ts";

const MAX_BODY_BYTES = 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const BANK_ACCOUNT = /^[0-9]{9,18}$/;

export interface Deps {
  getEnv: () => Record<string, string | undefined>;
  fetch?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
  newRequestId?: () => string;
}

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...extra },
  });
}

function corsHeaders(config: Config | null, origin: string | null): Record<string, string> {
  if (!config || !origin || !config.allowedOrigins.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type, apikey, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? fetch;
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());

  return async function handle(req: Request): Promise<Response> {
    const requestId = newRequestId();
    const loaded = loadConfig(deps.getEnv(), doFetch ? { fetch: doFetch } : {});
    const config = "error" in loaded ? null : loaded;
    const cors = corsHeaders(config, req.headers.get("origin"));

    if (!config) {
      log({
        level: "error",
        request_id: requestId,
        event: "config_invalid",
        detail: (loaded as { error: string }).error,
      });
      return json(500, { error: "server_misconfigured" }, cors);
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST")
      return json(405, { error: "method_not_allowed" }, { ...cors, allow: "POST, OPTIONS" });

    const auth = req.headers.get("authorization") ?? "";
    if (!/^Bearer\s+\S+$/i.test(auth)) return json(401, { error: "not_authenticated" }, cors);

    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: "body_too_large" }, cors);
    let body: { seller_id?: unknown; field?: unknown; value?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return json(400, { error: "invalid_input" }, cors);
    }
    if (typeof body.seller_id !== "string" || !UUID.test(body.seller_id))
      return json(400, { error: "invalid_input" }, cors);
    if (body.field !== "pan" && body.field !== "bank_account")
      return json(400, { error: "invalid_input" }, cors);
    if (typeof body.value !== "string") return json(400, { error: "invalid_input" }, cors);
    const value =
      body.field === "pan" ? body.value.trim().toUpperCase() : body.value.replace(/[\s-]/g, "");
    if (!(body.field === "pan" ? PAN : BANK_ACCOUNT).test(value)) {
      return json(
        400,
        { error: body.field === "pan" ? "invalid_pan" : "invalid_account_number" },
        cors,
      );
    }

    // The database decides whether this caller may edit this application right now.
    let app: Response;
    try {
      app = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/get_my_application`, {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          authorization: auth,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_seller_id: body.seller_id }),
      });
    } catch {
      log({ level: "error", request_id: requestId, event: "access_unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
    if (!app.ok) {
      let message: string | undefined;
      try {
        message = ((await app.json()) as { message?: string }).message;
      } catch {
        message = undefined;
      }
      if (message === "not_found") return json(404, { error: "not_found" }, cors);
      if (message === "not_authenticated" || app.status === 401 || app.status === 403)
        return json(401, { error: "not_authenticated" }, cors);
      log({ level: "error", request_id: requestId, event: "access_failed", status: app.status });
      return json(502, { error: "upstream_error" }, cors);
    }
    const application = (await app.json()) as { can_edit?: unknown };
    if (application.can_edit !== true) {
      // An APPROVED seller cannot edit the application, but the shop owner may change the bank account (migration 0080): the database decides.
      let allowed = false;
      if (body.field === "bank_account") {
        try {
          const r = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/can_change_bank_account`, {
            method: "POST",
            headers: {
              apikey: config.anonKey,
              authorization: auth,
              "content-type": "application/json",
              "content-profile": "api",
            },
            body: JSON.stringify({ p_seller_id: body.seller_id }),
          });
          allowed = r.ok && (await r.json()) === true;
        } catch {
          log({ level: "error", request_id: requestId, event: "bank_gate_unreachable" });
          return json(502, { error: "upstream_error" }, cors);
        }
      }
      if (!allowed) return json(409, { error: "not_editable" }, cors);
    }

    let blob: Uint8Array;
    try {
      blob = await encryptKycValue(
        config.wrapper,
        { field: body.field, sellerId: body.seller_id },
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
      return json(500, { error: "encrypt_failed" }, cors);
    }
    log({
      level: "info",
      request_id: requestId,
      event: "field_encrypted",
      field: body.field,
      seller_id: body.seller_id,
    });
    return json(
      200,
      { enc: encodeBase64(blob), last4: value.slice(-4), key_id: config.wrapper.keyId },
      cors,
    );
  };
}
