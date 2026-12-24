// delivery-proof-url: mints a short-lived signed URL for ONE delivery proof photo (SELF and PICKUP handover, migration 0088), for staff.
//
// Why a function and not SQL: the delivery-proof bucket is private and has no client read policy. Viewing is a two-step handshake:
//   1. Call api.access_delivery_proof(shipment_id) through PostgREST AS THE CALLER (their JWT). The database decides who may view
//      (staff with delivery.exceptions at AAL2) and writes the audit row.
//   2. Only if that succeeds, sign a URL for the exact path it returned, with the service role key.
// The path never comes from the request, only from the database. Nothing sensitive is logged (no token, no path, no URL).
//
// Deployed with verify_jwt = true: the gateway rejects calls without a valid JWT before this code runs. The database check in step 1 is
// the authorisation; this function never trusts the claims itself.

import { loadConfig, type Config } from "./config.ts";

const MAX_BODY_BYTES = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** PostgREST raises P0001 as a 400 with {message: "<code>"}; map the codes the RPC uses. */
function mapRpcError(
  status: number,
  message: string | undefined,
): { status: number; code: string } {
  if (message === "not_authenticated") return { status: 401, code: "not_authenticated" };
  if (message === "not_found") return { status: 404, code: "not_found" };
  if (message === "invalid_input") return { status: 400, code: "invalid_input" };
  if (status === 401 || status === 403) return { status: 401, code: "not_authenticated" };
  return { status: 502, code: "upstream_error" };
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
    let documentId: unknown;
    try {
      const parsed = JSON.parse(raw) as { shipment_id?: unknown };
      documentId = parsed.shipment_id;
    } catch {
      return json(400, { error: "invalid_input" }, cors);
    }
    if (typeof documentId !== "string" || !UUID.test(documentId))
      return json(400, { error: "invalid_input" }, cors);

    // Step 1: the database decides, with the caller's own token.
    let access: Response;
    try {
      access = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/access_delivery_proof`, {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          authorization: auth,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify({ p_shipment_id: documentId }),
      });
    } catch {
      log({ level: "error", request_id: requestId, event: "access_unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
    if (!access.ok) {
      let message: string | undefined;
      try {
        message = ((await access.json()) as { message?: string }).message;
      } catch {
        message = undefined;
      }
      const mapped = mapRpcError(access.status, message);
      log({
        level: mapped.status >= 500 ? "error" : "info",
        request_id: requestId,
        event: "access_refused",
        status: mapped.status,
        code: mapped.code,
      });
      return json(mapped.status, { error: mapped.code }, cors);
    }
    const granted = (await access.json()) as { bucket?: unknown; path?: unknown };
    if (
      granted.bucket !== "delivery-proof" ||
      typeof granted.path !== "string" ||
      !/^sellers\/[0-9a-f-]{36}\/shipments\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/.test(granted.path)
    ) {
      log({ level: "error", request_id: requestId, event: "access_bad_shape" });
      return json(502, { error: "upstream_error" }, cors);
    }

    // Step 2: sign exactly that path.
    const encodedPath = granted.path.split("/").map(encodeURIComponent).join("/");
    let signed: Response;
    try {
      signed = await doFetch(
        `${config.supabaseUrl}/storage/v1/object/sign/delivery-proof/${encodedPath}`,
        {
          method: "POST",
          headers: {
            apikey: config.serviceRoleKey,
            authorization: `Bearer ${config.serviceRoleKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ expiresIn: config.ttlSeconds }),
        },
      );
    } catch {
      log({ level: "error", request_id: requestId, event: "sign_unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
    if (!signed.ok) {
      log({ level: "error", request_id: requestId, event: "sign_failed", status: signed.status });
      return json(
        signed.status === 404 ? 404 : 502,
        { error: signed.status === 404 ? "not_found" : "upstream_error" },
        cors,
      );
    }
    const body = (await signed.json()) as { signedURL?: unknown };
    if (typeof body.signedURL !== "string" || !body.signedURL.startsWith("/")) {
      log({ level: "error", request_id: requestId, event: "sign_bad_shape" });
      return json(502, { error: "upstream_error" }, cors);
    }
    log({ level: "info", request_id: requestId, event: "url_issued", shipment_id: documentId });
    return json(
      200,
      { url: `${config.supabaseUrl}/storage/v1${body.signedURL}`, expires_in: config.ttlSeconds },
      cors,
    );
  };
}
