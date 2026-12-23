// dev-otp-signin: DEV ONLY shortcut so ANY Indian mobile number can sign in on the dev project with a fixed test code (default 123456).
// DBSCHEMA C-216. Supabase Auth cannot do this itself: a fixed code works only for a finite list of test numbers, and the Send SMS hook
// cannot choose the code Auth generates.
//
// How it works: the app asks `start` whether the number is in dev mode, and if so calls `verify` with the code. When the code is right the
// function creates the user (or finds the one it created earlier), sets a fresh random password with the GoTrue admin API and returns it
// once. The app then signs in with that password through the normal Auth endpoint, so the session is a real Auth session.
//
// Guards (all must hold, every request; each fails closed):
//   1. APP_ENV = dev and DEV_OTP_ENABLED = true (function secrets)
//   2. the database carries the dev marker row (api.dev_otp_marker, service role only)
//   3. the account is new, was created by this function (app_metadata.dev_otp = true), or is an abandoned empty signup (never confirmed,
//      never signed in, no role: `claimable`, migration 0219; it is flagged dev_otp when claimed). An account made any other way (a real seller,
//      staff, the fixed test numbers) is never signed in here: the answer is mode "normal" and the app uses the SMS flow.
// Not a real login: when any guard fails, `start` answers { mode: "normal" } and `verify` refuses. Remove before launch (LAUNCH-READINESS).
//
// Logging: structured JSON, the phone masked to its last two digits, the code and the password never.

import { loadConfig, type Config } from "./config.ts";

const MAX_BODY_BYTES = 1024;
const WINDOW_MS = 60_000;
const MAX_PER_PHONE = 10;
const MAX_PER_IP = 40;

export interface Deps {
  getEnv: () => Record<string, string | undefined>;
  fetch?: typeof fetch;
  log?: (entry: Record<string, unknown>) => void;
  now?: () => number;
  newRequestId?: () => string;
  randomPassword?: () => string;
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

/** An Indian mobile as +91XXXXXXXXXX, or null. Accepts 10 digits, 0, 91 or +91 prefixes, spaces and dashes. */
export function normalisePhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let d = input.replace(/[\s-]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (/^91\d{10}$/.test(d)) d = d.slice(2);
  else if (/^0\d{10}$/.test(d)) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

function mask(e164: string): string {
  return `********${e164.slice(-2)}`;
}

function defaultPassword(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? fetch;
  const log =
    deps.log ?? ((entry) => console.log(JSON.stringify({ fn: "dev-otp-signin", ...entry })));
  const now = deps.now ?? Date.now;
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());
  const randomPassword = deps.randomPassword ?? defaultPassword;
  // Per instance counters. A cold start resets them; this is a speed bump on a dev project, not a security boundary (the guards are).
  const hits = new Map<string, number[]>();

  function limited(key: string, max: number): boolean {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((x) => t - x < WINDOW_MS);
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 5000)
      for (const [k, v] of hits) if (v.every((x) => t - x >= WINDOW_MS)) hits.delete(k);
    return recent.length > max;
  }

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

    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) return json(413, { error: "body_too_large" }, cors);
    let body: { action?: unknown; phone?: unknown; code?: unknown };
    try {
      body = JSON.parse(raw) as typeof body;
    } catch {
      return json(400, { error: "invalid_input" }, cors);
    }
    const phone = normalisePhone(body.phone);
    if (!phone || (body.action !== "start" && body.action !== "verify"))
      return json(400, { error: "invalid_input" }, cors);

    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown";
    if (limited(`phone:${phone}`, MAX_PER_PHONE) || limited(`ip:${ip}`, MAX_PER_IP)) {
      log({ level: "warn", request_id: requestId, event: "rate_limited", phone: mask(phone) });
      return json(429, { error: "rate_limited" }, { ...cors, "retry-after": "60" });
    }

    const service = {
      apikey: config.serviceRoleKey,
      authorization: `Bearer ${config.serviceRoleKey}`,
      "content-type": "application/json",
    };
    const rpc = (name: string, args: unknown) =>
      doFetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: { ...service, "content-profile": "api" },
        body: JSON.stringify(args),
      });

    // Guard 1 and 2. Off means "use the normal flow" for start, and a refusal for verify.
    const off = () =>
      body.action === "start"
        ? json(200, { mode: "normal" }, cors)
        : json(403, { error: "disabled" }, cors);
    if (!config.enabled) return off();
    try {
      const marker = await rpc("dev_otp_marker", {});
      if (!marker.ok || (await marker.json()) !== true) {
        log({ level: "warn", request_id: requestId, event: "marker_absent" });
        return off();
      }

      // Guard 3.
      const lookup = await rpc("dev_otp_user", { p_phone: phone });
      if (!lookup.ok) {
        log({
          level: "error",
          request_id: requestId,
          event: "lookup_failed",
          status: lookup.status,
        });
        return json(502, { error: "upstream_error" }, cors);
      }
      const found = (await lookup.json()) as {
        exists?: boolean;
        dev_otp?: boolean;
        claimable?: boolean;
        id?: string | null;
      };
      // New, made by this function, or an abandoned empty signup (never confirmed, never signed in, holds nothing: api.dev_otp_user).
      const usable = !found.exists || found.dev_otp === true || found.claimable === true;

      if (body.action === "start") {
        return json(200, { mode: usable ? "dev" : "normal" }, cors);
      }

      if (!usable) {
        log({ level: "info", request_id: requestId, event: "not_dev_account", phone: mask(phone) });
        return json(403, { error: "not_dev_account" }, cors);
      }
      if (body.code !== config.code) {
        log({ level: "info", request_id: requestId, event: "wrong_code", phone: mask(phone) });
        return json(401, { error: "invalid_code" }, cors);
      }

      const password = randomPassword();
      const write = found.exists
        ? await doFetch(`${config.supabaseUrl}/auth/v1/admin/users/${found.id}`, {
            method: "PUT",
            headers: service,
            body: JSON.stringify({
              password,
              phone_confirm: true,
              app_metadata: { dev_otp: true },
            }),
          })
        : await doFetch(`${config.supabaseUrl}/auth/v1/admin/users`, {
            method: "POST",
            headers: service,
            body: JSON.stringify({
              phone,
              phone_confirm: true,
              password,
              app_metadata: { dev_otp: true },
            }),
          });
      if (!write.ok) {
        log({
          level: "error",
          request_id: requestId,
          event: "admin_write_failed",
          status: write.status,
        });
        return json(502, { error: "upstream_error" }, cors);
      }
      log({
        level: "info",
        request_id: requestId,
        event: found.exists ? "dev_signin" : "dev_signup",
        phone: mask(phone),
      });
      return json(200, { password }, cors);
    } catch {
      log({ level: "error", request_id: requestId, event: "unreachable" });
      return json(502, { error: "upstream_error" }, cors);
    }
  };
}
