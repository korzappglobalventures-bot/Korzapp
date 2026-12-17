// razorpay-link-seller (docs/RAZORPAY-PLAN.md S4; DBSCHEMA C-197). One call = one RUN for one leased seller: create the Razorpay linked account,
// its stakeholder and its Route product, send the verified bank account, then read the provider's activation status and tell the database.
//
// Who may call: the worker job link-approved-sellers ONLY. Three checks, all fail closed: the platform verifies the JWT (verify_jwt on); the bearer
// must be the service-role key; and a signed 60-second internal token (_shared/internal-auth.ts, purpose "razorpay-link-seller") must match the
// exact body. The database then checks the lease (api.linked_account_begin), so a stray or replayed call cannot start work.
//
// Secrets: the PAN and the bank account number exist ONLY here, in memory, between decryptKycField and the one request that needs them.
// They are never logged, never put in an error, an audit row or an outbox event; the result of this function carries state and codes only.
// Every provider call has an intent row first (api.linked_account_action -> payments.provider_action); a call whose answer was lost is recorded as
// UNKNOWN and never repeated blindly: staff confirm it is absent (retry) or attach the account found at the provider.
//
// No real Razorpay call has ever been made by this code: every field name is [UNVERIFIED] (payload.ts).
import { loadConfig, type Config } from "./config.ts";
import {
  accountInputs,
  buildAccountBody,
  buildBankBody,
  buildProductBody,
  buildStakeholderBody,
  checkBank,
  checkPan,
  classifyAccountRefusal,
  mapActivation,
  parseContext,
  requirementsFrom,
  type LinkContext,
} from "./payload.ts";
import { RazorpayApiError, RazorpayHttp, sha256Hex } from "../_shared/razorpay-http.ts";
import { decryptKycField, KycDecryptError } from "../_shared/kyc-decrypt.ts";
import {
  INTERNAL_AUTH_HEADER,
  MemoryNonceStore,
  verifyInternalToken,
  type NonceStore,
} from "../_shared/internal-auth.ts";

export const PURPOSE = "razorpay-link-seller";
const MAX_BODY_BYTES = 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[A-Za-z0-9._:-]{8,48}$/;
const ACTOR = "edge:razorpay-link-seller";

export interface Deps {
  getEnv: () => Record<string, string | undefined>;
  fetch?: typeof fetch;
  /** Structured log sink. Receives ONLY {event, step?, code?, status?}: never a seller value (tests assert it). */
  log?: (entry: Record<string, unknown>) => void;
  nonces?: NonceStore;
  now?: () => Date;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

type Step = "account" | "stakeholder" | "product" | "bank";

/** What a run ends with: sent to api.linked_account_finish. */
interface Finish {
  state: string | null;
  reason: string | null;
  requirements?: { field: string; code: string }[] | null;
  errorCode: string | null;
  retryAfter?: number | null;
  /** What the caller of this function hears. */
  outcome: "done" | "stopped" | "retry_later";
}

class Stop extends Error {
  constructor(readonly finish: Finish) {
    super("stop");
  }
}

export function createHandler(deps: Deps) {
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const nonces = deps.nonces ?? new MemoryNonceStore();
  const log = (e: Record<string, unknown>) => deps.log?.(e);

  return async function handle(req: Request): Promise<Response> {
    if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
    const config = loadConfig(deps.getEnv(), { fetch: doFetch });
    if ("error" in config) {
      log({ event: "config_error", code: "config" });
      return json(500, { error: "server_misconfigured" });
    }

    // 1. who is calling: service-role bearer AND the signed internal token over this exact body
    const bearer = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
    const body = await req.text();
    if (new TextEncoder().encode(body).length > MAX_BODY_BYTES)
      return json(413, { error: "too_large" });
    const tok = await verifyInternalToken({
      secrets: config.internalSecrets,
      purpose: PURPOSE,
      token: req.headers.get(INTERNAL_AUTH_HEADER),
      body,
      ...(deps.now ? { now: deps.now() } : {}),
      nonces,
    });
    if (!sameString(bearer, config.serviceRoleKey) || !tok.ok) {
      log({ event: "unauthorized", code: tok.ok ? "bearer" : tok.reason });
      return json(401, { error: "unauthorized" });
    }

    let parsed: { seller_id?: unknown; request_id?: unknown };
    try {
      parsed = JSON.parse(body) as typeof parsed;
    } catch {
      return json(400, { error: "invalid_input" });
    }
    if (
      typeof parsed.seller_id !== "string" ||
      !UUID.test(parsed.seller_id) ||
      typeof parsed.request_id !== "string" ||
      !REQUEST_ID.test(parsed.request_id)
    ) {
      return json(400, { error: "invalid_input" });
    }

    try {
      const result = await run(config, parsed.seller_id, parsed.request_id);
      return json(200, result);
    } catch (e) {
      // Anything unexpected: the lease expires and the next run resumes from the intent rows. No detail leaves.
      log({ event: "run_failed", code: e instanceof Error ? e.name : "unknown" });
      return json(502, { error: "run_failed" });
    }
  };

  // -------------------------------------------------------------------------------------------------------------------------------------
  async function rpc(
    config: Config,
    name: string,
    args: Record<string, unknown>,
  ): Promise<{ ok: true; data: unknown } | { ok: false; code: string; status: number }> {
    let res: Response;
    try {
      res = await doFetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: {
          apikey: config.serviceRoleKey,
          authorization: `Bearer ${config.serviceRoleKey}`,
          "content-type": "application/json",
          "content-profile": "api",
        },
        body: JSON.stringify(args),
      });
    } catch {
      return { ok: false, code: "rpc_unreachable", status: 0 };
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const m = (data as { message?: unknown } | null)?.message;
      return {
        ok: false,
        code: typeof m === "string" && /^[a-z_]{3,40}$/.test(m) ? m : "rpc_error",
        status: res.status,
      };
    }
    return { ok: true, data };
  }

  async function run(
    config: Config,
    sellerId: string,
    requestId: string,
  ): Promise<Record<string, unknown>> {
    const begin = await rpc(config, "linked_account_begin", {
      p_seller_id: sellerId,
      p_request_id: requestId,
    });
    if (!begin.ok) {
      // no lease, seller closed or no longer approved, feature switched off, unknown seller: nothing to do and nothing to undo
      log({ event: "begin_refused", code: begin.code });
      return { ok: true, outcome: "not_eligible", code: begin.code };
    }
    const ctx = parseContext(begin.data);
    if (!ctx) {
      log({ event: "bad_context" });
      throw new Error("bad_context");
    }

    let fin: Finish;
    try {
      fin = await steps(config, ctx, requestId);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      fin = e.finish;
    }
    const done = await rpc(config, "linked_account_finish", {
      p_seller_id: sellerId,
      p_to_state: fin.state,
      p_reason: fin.reason,
      p_requirements: fin.requirements ?? null,
      p_error_code: fin.errorCode,
      p_retry_after_seconds: fin.retryAfter ?? null,
    });
    if (!done.ok && done.code === "invalid_state") {
      // the provider's status is not a legal move from where we are: keep the state, record why, and let staff look
      await rpc(config, "linked_account_finish", {
        p_seller_id: sellerId,
        p_to_state: null,
        p_reason: null,
        p_requirements: null,
        p_error_code: "illegal_move",
        p_retry_after_seconds: 3600,
      });
      return { ok: true, outcome: "stopped", state: ctx.state, code: "illegal_move" };
    }
    if (!done.ok) throw new Error("finish_failed");
    const st = (done.data as { state?: unknown } | null)?.state;
    return {
      ok: true,
      outcome: fin.outcome,
      state: typeof st === "string" ? st : null,
      code: fin.errorCode ?? fin.reason,
    };
  }

  function fail(
    errorCode: string,
    retryAfter: number | null = null,
    outcome: Finish["outcome"] = "retry_later",
  ): never {
    throw new Stop({ state: "failed", reason: null, errorCode, retryAfter, outcome });
  }
  function needsInfo(reason: string): never {
    throw new Stop({ state: "needs_clarification", reason, errorCode: null, outcome: "stopped" });
  }

  /** Reads one KYC field. A cap or refusal is an ANSWER: back off and try later. */
  async function secret(
    config: Config,
    ctx: LinkContext,
    field: "pan" | "bank_account",
    requestId: string,
  ): Promise<string> {
    try {
      const out = await decryptKycField(
        {
          supabaseUrl: config.supabaseUrl,
          serviceRoleKey: config.serviceRoleKey,
          wrapper: config.wrapper,
          ...(config.legacyKek ? { legacyKek: config.legacyKek } : {}),
          fetch: doFetch,
        },
        {
          sellerId: ctx.seller_id,
          field,
          reason: field === "pan" ? "linked_account_create" : "linked_account_bank",
          actorRef: ACTOR,
          requestId: `${requestId}:${field === "pan" ? "p" : "b"}`,
          ...(field === "bank_account" && ctx.bank ? { bankAccountId: ctx.bank.id } : {}),
        },
      );
      return out.value;
    } catch (e) {
      if (!(e instanceof KycDecryptError)) throw e;
      log({ event: "decrypt_refused", code: e.code });
      if (e.code === "rate_limited") fail("decrypt_rate_limited", 120);
      if (e.code === "rpc_rejected" && e.rpcMessage === "not_found") {
        if (field === "pan") needsInfo("pan_missing");
        fail("bank_missing_value", 3600);
      }
      if (e.code === "rpc_unreachable") fail("decrypt_unreachable", 300);
      return fail(`decrypt_${e.code}`, 1800);
    }
  }

  async function steps(config: Config, ctx: LinkContext, requestId: string): Promise<Finish> {
    const http = new RazorpayHttp({
      keyId: config.keyId,
      keySecret: config.keySecret,
      fetch: doFetch,
    });
    let accountId = ctx.pa_account_id;
    let stakeholderId = ctx.pa_stakeholder_id;
    let productId = ctx.pa_product_id;

    // ---- account, stakeholder, product: the three creation steps, each resumable ----
    if (!accountId || !stakeholderId || !productId) {
      if (!ctx.pan_present) needsInfo("pan_missing");
      const pan = await secret(config, ctx, "pan", requestId);
      const check = checkPan(pan);
      if (check === "malformed") needsInfo("pan_malformed");
      if (check === "not_individual") needsInfo("pan_not_individual");
      const inputs = accountInputs(ctx, pan);
      if ("reason" in inputs) {
        if (inputs.reason === "profile_not_configured") fail("profile_not_configured", 3600);
        needsInfo(inputs.reason);
      }

      if (!accountId) {
        accountId = await createStep(config, ctx, "account", null, async () => {
          const r = await http.request<{ id?: unknown }>("POST", "/v2/accounts", {
            body: buildAccountBody(inputs),
          });
          return typeof r.id === "string" ? r.id : null;
        });
      }
      if (!stakeholderId) {
        stakeholderId = await createStep(config, ctx, "stakeholder", null, async () => {
          const r = await http.request<{ id?: unknown }>(
            "POST",
            `/v2/accounts/${accountId}/stakeholders`,
            { body: buildStakeholderBody(inputs) },
          );
          return typeof r.id === "string" ? r.id : null;
        });
      }
      if (!productId) {
        productId = await createStep(config, ctx, "product", null, async () => {
          const r = await http.request<{ id?: unknown }>(
            "POST",
            `/v2/accounts/${accountId}/products`,
            { body: buildProductBody() },
          );
          return typeof r.id === "string" ? r.id : null;
        });
      }
    }

    // ---- bank: only a VERIFIED primary account, only when it differs from the one already sent (or staff asked again) ----
    let bankMissing = false;
    if (!ctx.bank) {
      bankMissing = true;
    } else if (ctx.bank_account_id_sent !== ctx.bank.id || ctx.resubmit) {
      const bank = ctx.bank;
      const account = await secret(config, ctx, "bank_account", requestId);
      if (!checkBank(account, bank.ifsc)) needsInfo("bank_malformed");
      await createStep(config, ctx, "bank", bank.id, async () => {
        await http.request("PATCH", `/v2/accounts/${accountId}/products/${productId}`, {
          body: buildBankBody(bank.holder, account, bank.ifsc),
        });
        return "ok";
      });
    }

    // ---- read the provider's status (a GET: safe to repeat) ----
    let product: unknown;
    try {
      product = await http.request("GET", `/v2/accounts/${accountId}/products/${productId}`);
    } catch (e) {
      if (e instanceof RazorpayApiError) {
        log({ event: "status_read_failed", status: e.status });
        fail(
          e.status === 429 ? "provider_rate_limited" : "provider_unavailable",
          e.status === 429 ? 300 : 600,
        );
      }
      throw e;
    }
    const mapped = mapActivation(
      (product as { activation_status?: unknown } | null)?.activation_status,
    );
    if (bankMissing && (mapped === null || mapped === "under_review")) {
      return { state: "awaiting_bank", reason: "bank_missing", errorCode: null, outcome: "done" };
    }
    if (mapped === null) {
      return { state: "under_review", reason: null, errorCode: null, outcome: "done" };
    }
    return {
      state: mapped,
      reason:
        mapped === "needs_clarification"
          ? "provider_needs_info"
          : mapped === "suspended"
            ? "provider_suspended"
            : mapped === "rejected"
              ? "provider_rejected"
              : null,
      requirements: mapped === "needs_clarification" ? requirementsFrom(product) : null,
      errorCode: null,
      outcome: "done",
    };
  }

  /**
   * One non-idempotent provider call, with its intent row first. Returns the provider id (or "ok" for the bank PATCH).
   * An intent that exists but is not done means an earlier run died around the call: the outcome is UNKNOWN and we stop.
   */
  async function createStep(
    config: Config,
    ctx: LinkContext,
    step: Step,
    bankId: string | null,
    call: () => Promise<string | null>,
  ): Promise<string> {
    const fingerprint = await sha256Hex(`${step}|${ctx.seller_id}|${bankId ?? ""}`);
    const intent = await rpc(config, "linked_account_action", {
      p_seller_id: ctx.seller_id,
      p_step: step,
      p_bank_account_id: bankId,
      p_request_hash: fingerprint,
    });
    if (!intent.ok) {
      log({ event: "action_refused", step, code: intent.code });
      if (intent.code === "invalid_state" || intent.code === "not_found")
        throw new Stop({ state: null, reason: null, errorCode: null, outcome: "stopped" });
      fail(intent.code === "idempotency_conflict" ? "idempotency_conflict" : "action_failed", 1800);
    }
    const a = intent.data as { created?: unknown; status?: unknown; provider_id?: unknown };
    if (a.status === "done") {
      if (typeof a.provider_id === "string") return a.provider_id;
      if (step === "bank") return "ok";
    }
    if (a.created !== true) {
      // intended or unknown from an earlier run: do NOT call again
      await record(config, ctx, step, bankId, "unknown", null, "outcome_unknown");
      fail("outcome_unknown", null, "stopped");
    }
    try {
      const id = await call();
      if (!id) {
        await record(config, ctx, step, bankId, "unknown", null, "bad_provider_answer");
        fail("outcome_unknown", null, "stopped");
      }
      await record(config, ctx, step, bankId, "done", step === "bank" ? null : id, null);
      return id as string;
    } catch (e) {
      if (e instanceof Stop) throw e;
      if (e instanceof RazorpayApiError) {
        log({ event: "provider_call_failed", step, status: e.status });
        if (e.status === 0 || e.status >= 500) {
          // the request may or may not have been processed: UNKNOWN, never repeated blindly
          await record(config, ctx, step, bankId, "unknown", null, "outcome_unknown");
          fail("outcome_unknown", null, "stopped");
        }
        if (e.status === 429) {
          await record(config, ctx, step, bankId, "failed", null, "rate_limited");
          fail("provider_rate_limited", 300);
        }
        // a definite refusal (4xx): nothing was created
        const kind =
          step === "account" ? classifyAccountRefusal(e.description) : "provider_refused";
        await record(config, ctx, step, bankId, "failed", null, kind);
        if (kind === "email_conflict" || kind === "duplicate_account") needsInfo(kind);
        if (step === "bank") needsInfo("bank_refused");
        fail("provider_refused", 3600, "stopped");
      }
      throw e;
    }
  }

  async function record(
    config: Config,
    ctx: LinkContext,
    step: Step,
    bankId: string | null,
    outcome: "done" | "failed" | "unknown",
    providerId: string | null,
    code: string | null,
  ): Promise<void> {
    const r = await rpc(config, "linked_account_record", {
      p_seller_id: ctx.seller_id,
      p_step: step,
      p_outcome: outcome,
      p_provider_id: providerId,
      p_code: code,
      p_bank_account_id: bankId,
    });
    // If the answer cannot be recorded the intent row stays "intended": the next run reads it as UNKNOWN and stops for a person.
    if (!r.ok) {
      log({ event: "record_failed", step, code: r.code });
      throw new Error("record_failed");
    }
  }
}
