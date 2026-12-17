// create-payment-order (docs/RAZORPAY-PLAN.md E and J "S2"; docs/05-system-design.md s28 steps 2 to 3). Two actions in one function so a single
// set of secrets and one deployment cover Standard Checkout:
//
//   { action: "create", order_id }
//       Creates (or reuses) the Razorpay order of OUR payment intent and returns { razorpay_order_id, key_id }. The amount, the order and the
//       intent come from OUR database; nothing the browser sends is used for money.
//   { action: "confirm", order_id, razorpay_order_id, razorpay_payment_id, razorpay_signature }
//       The success-callback FAST PATH. The signature is only a hint: the function fetches the payment from Razorpay itself, and the database
//       applies it through the EXISTING api.apply_payment_captured after FOUR checks (the payment's order is ours, the amount equals the intent,
//       the provider says captured, the caller owns the order). The webhook stays the source of truth (D8); this only shortens the wait.
//
// Authorisation: verify_jwt is on. Step 1 of both actions calls api.payment_order_context / api.payment_fastpath_begin AS THE CALLER (their JWT),
// so ownership is decided by the database. Only then are the service-role functions used. No body, key, signature or header is ever logged.
//
// Razorpay calls: plain fetch through the shared client (supabase/functions/_shared/razorpay-http.ts, byte-identical to the worker copy). TEST
// keys only (the shared guard refuses live keys and a test key in production). No retry loops: a lost answer is recovered by looking the order
// up by its receipt (GET /v1/orders?receipt=), never by blindly posting again.
import { loadConfig, type Config } from "./config.ts";
import {
  RazorpayApiError,
  RazorpayHttp,
  assertPaise,
  orderReceipt,
  sha256Hex,
  verifyCheckoutSignature,
} from "../_shared/razorpay-http.ts";

const MAX_BODY_BYTES = 2048;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROVIDER_ID = /^[A-Za-z0-9_]{1,64}$/;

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

/** The four-function CORS fix of the repo: supabase-js also sends apikey and x-client-info. */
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

class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(code);
  }
}

/** PostgREST raises P0001 as a 400 with {message: "<code>"}. */
const DB_CODES: Record<string, number> = {
  not_authenticated: 401,
  not_found: 404,
  invalid_input: 400,
  invalid_state: 409,
  no_payment_intent: 409,
  order_expired: 410,
  prepaid_disabled: 503,
  payment_model_not_approved: 403,
  rate_limited: 429,
  idempotency_conflict: 409,
  fastpath_not_owner: 403,
  fastpath_order_mismatch: 400,
  fastpath_amount_mismatch: 400,
  fastpath_not_captured: 409,
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)));
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());

  async function rpc(
    config: Config,
    name: string,
    args: Obj,
    asCaller: string | null,
  ): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: {
          apikey: asCaller ? config.anonKey : config.serviceRoleKey,
          authorization: asCaller ?? `Bearer ${config.serviceRoleKey}`,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify(args),
      });
    } catch {
      throw new Refused(502, "upstream_error");
    }
    if (!res.ok) {
      let message: string | undefined;
      try {
        message = ((await res.json()) as { message?: string }).message;
      } catch {
        message = undefined;
      }
      if (message && message in DB_CODES) throw new Refused(DB_CODES[message] as number, message);
      if (res.status === 401 || res.status === 403) throw new Refused(401, "not_authenticated");
      throw new Refused(502, "upstream_error");
    }
    try {
      return await res.json();
    } catch {
      return null;
    }
  }

  const obj = (v: unknown): Obj => {
    if (!isObj(v)) throw new Refused(502, "upstream_error");
    return v;
  };

  // ------------------------------------------------------------------------------------------------------------------------------
  // create
  // ------------------------------------------------------------------------------------------------------------------------------
  async function create(config: Config, auth: string, orderId: string, rid: string) {
    const rz = new RazorpayHttp({
      keyId: config.keyId,
      keySecret: config.keySecret,
      fetch: doFetch,
    });
    const ctx = obj(await rpc(config, "payment_order_context", { p_order_id: orderId }, auth));
    if (ctx["provider"] !== "razorpay") throw new Refused(409, "invalid_state");
    if (ctx["intent_status"] !== "created" && ctx["intent_status"] !== "pending")
      throw new Refused(409, "invalid_state");
    const intentId = String(ctx["intent_id"]);
    if (!UUID.test(intentId)) throw new Refused(502, "upstream_error");
    const amount = assertPaise(Number(ctx["amount_paise"]));
    let attempt = Number(ctx["attempt_no"]);
    const secondsLeft = Number(ctx["seconds_left"]);

    for (let round = 0; round < 2; round++) {
      const receipt = orderReceipt(intentId, attempt);
      // Route (slice S5): only when the approved payments.model row says "route" does the order carry transfers, each ON HOLD, so no seller is paid
      // before the release gate. [UNVERIFIED] field names: transfers[].account, amount, currency, on_hold, notes (plan B3 and Q-route).
      const plan = obj(
        await rpc(
          config,
          "payment_order_transfers",
          { p_intent_id: intentId, p_attempt_no: attempt },
          null,
        ),
      );
      const route = plan["model"] === "route";
      if (route && plan["ok"] !== true) {
        // never create a Route-model order without its transfers: the money would sit unheld in the seller's reach later
        log({
          level: "error",
          request_id: rid,
          event: "transfer_plan_unavailable",
          reason: String(plan["reason"] ?? "unknown").slice(0, 40),
        });
        throw new Refused(409, "transfer_plan_unavailable");
      }
      const transfers = route
        ? (Array.isArray(plan["transfers"]) ? (plan["transfers"] as Obj[]) : []).map((t) => ({
            account: String(t["account"]),
            amount: assertPaise(Number(t["amount_paise"]), "transfer amount"),
            currency: "INR",
            on_hold: true,
            notes: {
              korza_transfer_id: String(t["transfer_id"]),
              korza_shipment_id: String(t["shipment_id"]),
            },
          }))
        : [];
      const body: Obj = {
        amount,
        currency: "INR",
        receipt,
        notes: { korza_intent_id: intentId },
        ...(transfers.length > 0 ? { transfers } : {}),
      };
      const begin = obj(
        await rpc(
          config,
          "payment_order_begin",
          {
            p_intent_id: intentId,
            p_key_mode: config.keyMode,
            p_request_hash: await sha256Hex(JSON.stringify(body)),
          },
          null,
        ),
      );
      attempt = Number(begin["attempt_no"]);
      const stored = typeof begin["pa_order_id"] === "string" ? begin["pa_order_id"] : null;

      if (stored) {
        // Reuse the Razorpay order while it can still take a payment (plan E).
        let existing: Obj | null = null;
        try {
          existing = obj(await rz.request("GET", `/v1/orders/${encodeURIComponent(stored)}`));
        } catch (e) {
          if (e instanceof RazorpayApiError && isGone(e)) {
            await rpc(
              config,
              "payment_order_bump",
              { p_intent_id: intentId, p_attempt_no: attempt },
              null,
            );
            attempt += 1;
            log({ level: "warn", request_id: rid, event: "provider_order_gone" });
            continue; // create a new order under attempt + 1
          }
          log({ level: "error", request_id: rid, event: "order_fetch_failed" });
          throw new Refused(502, "provider_unavailable");
        }
        if (existing["status"] === "paid") throw new Refused(409, "already_paid");
        if (route && plan["attached_order"] !== stored) {
          // this order was made without the current transfers (before the model was switched on, or the plan changed): paying it would leave the money
          // unheld, so it is not reused; a new attempt is created under attempt + 1
          await rpc(
            config,
            "payment_order_bump",
            { p_intent_id: intentId, p_attempt_no: attempt },
            null,
          );
          attempt += 1;
          log({ level: "warn", request_id: rid, event: "provider_order_without_transfers" });
          continue;
        }
        if (existing["amount"] !== amount || existing["currency"] !== "INR") {
          log({ level: "error", request_id: rid, event: "order_amount_mismatch" });
          throw new Refused(502, "provider_mismatch");
        }
        return reply(config, stored, secondsLeft);
      }

      // Create. A duplicate receipt, a timeout or a 5xx may still have created the order: look it up by receipt before giving up.
      let providerOrderId: string | null = null;
      try {
        const o = obj(await rz.request("POST", "/v1/orders", { body }));
        providerOrderId = typeof o["id"] === "string" ? o["id"] : null;
      } catch (e) {
        if (!(e instanceof RazorpayApiError)) throw e;
        providerOrderId = await findByReceipt(rz, receipt, amount);
        if (!providerOrderId) {
          const hard = e.status >= 400 && e.status < 500 && e.status !== 429;
          await rpc(
            config,
            "payment_order_resolve",
            {
              p_intent_id: intentId,
              p_attempt_no: attempt,
              p_status: hard ? "failed" : "unknown",
              p_result_code: (e.code ?? `HTTP_${e.status}`)
                .replace(/[^A-Za-z0-9_]/g, "_")
                .slice(0, 100),
            },
            null,
          );
          log({ level: "error", request_id: rid, event: "order_create_failed", status: e.status });
          throw new Refused(502, hard ? "provider_rejected" : "provider_unavailable");
        }
      }
      if (!providerOrderId || !PROVIDER_ID.test(providerOrderId))
        throw new Refused(502, "upstream_error");
      await rpc(
        config,
        "payment_order_attach",
        {
          p_intent_id: intentId,
          p_attempt_no: attempt,
          p_provider_order_id: providerOrderId,
          p_key_mode: config.keyMode,
        },
        null,
      );
      if (route) {
        await rpc(
          config,
          "payment_order_transfers_attached",
          { p_intent_id: intentId, p_provider_order_id: providerOrderId },
          null,
        );
      }
      return reply(config, providerOrderId, secondsLeft);
    }
    throw new Refused(502, "upstream_error");
  }

  function reply(config: Config, providerOrderId: string, secondsLeft: number) {
    // only the Razorpay order id and the PUBLIC key id (the secret never leaves this function)
    return { razorpay_order_id: providerOrderId, key_id: config.keyId, seconds_left: secondsLeft };
  }

  // ------------------------------------------------------------------------------------------------------------------------------
  // confirm (the fast path)
  // ------------------------------------------------------------------------------------------------------------------------------
  async function confirm(config: Config, auth: string, input: Obj, orderId: string, rid: string) {
    const paymentId = input["razorpay_payment_id"];
    const signature = input["razorpay_signature"];
    const theirOrder = input["razorpay_order_id"];
    if (
      typeof paymentId !== "string" ||
      !PROVIDER_ID.test(paymentId) ||
      typeof signature !== "string" ||
      typeof theirOrder !== "string"
    )
      throw new Refused(400, "invalid_input");

    // rate limit and ownership, as the caller
    const fp = obj(await rpc(config, "payment_fastpath_begin", { p_order_id: orderId }, auth));
    const ourOrder = String(fp["pa_order_id"]);
    const userId = String(fp["user_id"]);
    // the signature is computed over OUR stored order id, never the one Checkout returned (docs); a different one is refused
    if (theirOrder !== ourOrder) throw new Refused(400, "order_mismatch");
    if (!(await verifyCheckoutSignature(ourOrder, paymentId, signature, config.keySecret))) {
      log({ level: "warn", request_id: rid, event: "checkout_signature_invalid" });
      throw new Refused(400, "bad_signature");
    }

    // ask Razorpay what really happened
    const rz = new RazorpayHttp({
      keyId: config.keyId,
      keySecret: config.keySecret,
      fetch: doFetch,
    });
    let pay: Obj;
    try {
      pay = obj(await rz.request("GET", `/v1/payments/${encodeURIComponent(paymentId)}`));
    } catch {
      log({ level: "error", request_id: rid, event: "payment_fetch_failed" });
      throw new Refused(502, "provider_unavailable");
    }
    const status = typeof pay["status"] === "string" ? pay["status"] : "";
    if (status !== "captured") {
      // authorized (capture follows on its own) or failed: nothing to apply; the webhook decides
      return { state: "pending", provider_status: status === "failed" ? "failed" : "not_captured" };
    }
    const amount = pay["amount"];
    if (typeof amount !== "number" || !Number.isSafeInteger(amount))
      throw new Refused(502, "upstream_error");
    let applied: Obj;
    try {
      applied = obj(
        await rpc(
          config,
          "payment_fastpath_apply",
          {
            p_user_id: userId,
            p_order_id: orderId,
            p_provider_order_id: typeof pay["order_id"] === "string" ? pay["order_id"] : "",
            p_provider_payment_id: paymentId,
            p_amount_paise: amount,
            p_status: status,
            p_method: typeof pay["method"] === "string" ? pay["method"] : null,
          },
          null,
        ),
      );
    } catch (e) {
      if (e instanceof Refused && e.code.startsWith("fastpath_")) {
        log({ level: "warn", request_id: rid, event: "fastpath_refused", code: e.code });
      }
      throw e;
    }
    const result = String(applied["result"] ?? "");
    const state =
      result === "captured"
        ? "paid"
        : result === "cancelled_late_capture"
          ? "late"
          : result === "amount_mismatch" || result === "duplicate_capture"
            ? "review"
            : "pending";
    log({ level: "info", request_id: rid, event: "fastpath_applied", result });
    return { state };
  }

  return async function handle(req: Request): Promise<Response> {
    const rid = newRequestId();
    const loaded = loadConfig(deps.getEnv());
    const config = "error" in loaded ? null : loaded;
    const cors = corsHeaders(config, req.headers.get("origin"));

    if (!config) {
      log({
        level: "error",
        request_id: rid,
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
    let input: Obj;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isObj(parsed)) throw new Error("not an object");
      input = parsed;
    } catch {
      return json(400, { error: "invalid_input" }, cors);
    }
    const orderId = input["order_id"];
    if (typeof orderId !== "string" || !UUID.test(orderId))
      return json(400, { error: "invalid_input" }, cors);
    const action = input["action"] ?? "create";

    try {
      if (action === "create") return json(200, await create(config, auth, orderId, rid), cors);
      if (action === "confirm")
        return json(200, await confirm(config, auth, input, orderId, rid), cors);
      return json(400, { error: "invalid_input" }, cors);
    } catch (e) {
      if (e instanceof Refused) {
        if (e.status >= 500)
          log({ level: "error", request_id: rid, event: "refused", code: e.code });
        return json(e.status, { error: e.code }, cors);
      }
      log({ level: "error", request_id: rid, event: "unexpected" }); // no message: it could carry a value
      return json(500, { error: "internal_error" }, cors);
    }
  };
}

/** Razorpay answers an unknown id with 404 or with a 400 saying it does not exist ([UNVERIFIED] which; both are treated as gone). */
function isGone(e: RazorpayApiError): boolean {
  return (
    e.status === 404 || (e.status === 400 && /does not exist|not found/i.test(e.description ?? ""))
  );
}

async function findByReceipt(
  rz: RazorpayHttp,
  receipt: string,
  amount: number,
): Promise<string | null> {
  try {
    const r = await rz.request<{ items?: unknown[] }>("GET", "/v1/orders", {
      query: { receipt, count: 5 },
    });
    for (const it of r.items ?? []) {
      if (
        isObj(it) &&
        it["receipt"] === receipt &&
        it["amount"] === amount &&
        typeof it["id"] === "string"
      )
        return it["id"];
    }
  } catch {
    // the lookup itself failed: the caller treats the outcome as unknown
  }
  return null;
}
