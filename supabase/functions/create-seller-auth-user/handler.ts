// create-seller-auth-user: field-agent-assisted onboarding, step 1. Creates the SELLER's own phone-login account so that
// api.create_seller_application(..., p_owner_user_id) can make them the owner (created_by stays the agent).
//
// Authorisation: the database decides. The function asks api.has_permission('sellers.onboard_assisted') through PostgREST with the CALLER's
// JWT (field_agent and super_admin hold it; platform roles need an AAL2 token, DBSCHEMA C-33). Only then does it use the service role key,
// and only to call the GoTrue admin "create user" endpoint with phone_confirm = true (the agent is physically with the seller, who proves
// the number at their first login by OTP). The phone number is never logged.
//
// Deployed with verify_jwt = true.

import { loadConfig, type Config } from "./config.ts";

const MAX_BODY_BYTES = 1024;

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

/** An Indian mobile number as +91XXXXXXXXXX, or null. Accepts 10 digits, 0/91/+91 prefixes, spaces and dashes. */
export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  const m = /^(?:\+91|91|0)?([6-9][0-9]{9})$/.exec(digits);
  return m ? `+91${m[1]}` : null;
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? fetch;
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());

  return async function handle(req: Request): Promise<Response> {
    const requestId = newRequestId();
    const loaded = loadConfig(deps.getEnv());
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
    let phoneInput: unknown;
    try {
      phoneInput = (JSON.parse(raw) as { phone?: unknown }).phone;
    } catch {
      return json(400, { error: "invalid_input" }, cors);
    }
    const phone = typeof phoneInput === "string" ? normalizeIndianMobile(phoneInput) : null;
    if (!phone) return json(400, { error: "invalid_phone" }, cors);

    // Step 1: may this caller onboard sellers? The database answers with their own token.
    let perm: Response;
    try {
      perm = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/has_permission`, {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          authorization: auth,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_key: "sellers.onboard_assisted" }),
      });
    } catch {
      log({ level: "error", request_id: requestId, event: "permission_unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
    if (perm.status === 401 || perm.status === 403)
      return json(401, { error: "not_authenticated" }, cors);
    if (!perm.ok) {
      log({
        level: "error",
        request_id: requestId,
        event: "permission_failed",
        status: perm.status,
      });
      return json(502, { error: "upstream_error" }, cors);
    }
    if ((await perm.json()) !== true) {
      log({ level: "info", request_id: requestId, event: "forbidden" });
      return json(403, { error: "forbidden" }, cors);
    }

    // Step 2: create the account (service role, GoTrue admin API).
    let created: Response;
    try {
      created = await doFetch(`${config.supabaseUrl}/auth/v1/admin/users`, {
        method: "POST",
        headers: {
          apikey: config.serviceRoleKey,
          authorization: `Bearer ${config.serviceRoleKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ phone, phone_confirm: true }),
      });
    } catch {
      log({ level: "error", request_id: requestId, event: "create_unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
    if (!created.ok) {
      let code: string | undefined;
      try {
        const b = (await created.json()) as { error_code?: string };
        code = b.error_code;
      } catch {
        code = undefined;
      }
      if (created.status === 422 && (code === "phone_exists" || code === "user_already_exists")) {
        log({ level: "info", request_id: requestId, event: "phone_already_registered" });
        return json(409, { error: "phone_already_registered" }, cors);
      }
      log({
        level: "error",
        request_id: requestId,
        event: "create_failed",
        status: created.status,
      });
      return json(502, { error: "upstream_error" }, cors);
    }
    const user = (await created.json()) as { id?: unknown };
    if (typeof user.id !== "string") {
      log({ level: "error", request_id: requestId, event: "create_bad_shape" });
      return json(502, { error: "upstream_error" }, cors);
    }
    log({ level: "info", request_id: requestId, event: "user_created", user_id: user.id });
    return json(200, { user_id: user.id }, cors);
  };
}
