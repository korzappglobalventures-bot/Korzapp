// Tests for razorpay-link-seller. NO network and NO Razorpay: a fake fetch plays the database RPCs and the provider. Every Razorpay field name is
// [UNVERIFIED] (payload.ts), so these tests prove OUR logic (resume, unknown outcomes, no secrets in logs or database calls), not the provider wire.
import { describe, expect, it } from "vitest";
import { createHandler, PURPOSE, type Deps } from "./handler.ts";
import { INTERNAL_AUTH_HEADER, signInternalToken } from "../_shared/internal-auth.ts";
import { LocalKekWrapper } from "../_shared/kms.ts";
import { encryptKycValue } from "../_shared/kyc-envelope.ts";
import {
  accountInputs,
  checkPan,
  classifyAccountRefusal,
  mapActivation,
  parseContext,
  requirementsFrom,
  usableEmail,
} from "./payload.ts";

const SELLER = "c4000000-0000-7000-8000-0000000000a1";
const BANK_ID = "c4000000-0000-7000-8000-0000000000b1";
const PAN = "ABCPE1234F";
const COMPANY_PAN = "ABCCE1234F";
const ACCT_NO = "123456789012";
const EMAIL = "owner@shop-example.in";
const PHONE = "+919876543210";
const SERVICE = "service-role-key-DO-NOT-LOG";
const INTERNAL = "s".repeat(40);
const KEY_SECRET = "razorpay-key-secret-DO-NOT-LOG";
const KEK = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const REQUEST_ID = "req-link-000001";
const BASE_ENV = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  INTERNAL_FUNCTION_HMAC_SECRET: INTERNAL,
  RAZORPAY_KEY_ID: "rzp_test_abcdef123456",
  RAZORPAY_KEY_SECRET: KEY_SECRET,
  APP_ENV: "dev",
  KYC_KEK_BASE64: KEK,
  KYC_KEK_ID: "dev-1",
};

const ctxBase = () => ({
  seller_id: SELLER,
  state: "creating",
  epoch: 1,
  attempts: 1,
  resubmit: false,
  pa_account_id: null,
  pa_stakeholder_id: null,
  pa_product_id: null,
  bank_account_id_sent: null,
  seller: { display_name: "Asha Crafts", legal_name: "Asha Devi", tax_segment: "C", gstin: null },
  owner: { email: EMAIL, phone_e164: PHONE },
  address: {
    address: { line1: "12 Market Road", city: "Jaipur", state_code: "08" },
    pincode: "302001",
  },
  bank: { id: BANK_ID, holder: "Asha Devi", ifsc: "HDFC0001234", last4: "9012" },
  pan_present: true,
  config: { category: "ecommerce", subcategory: "handicrafts", business_type: "individual" },
});

type Answer =
  | Response
  | Record<string, unknown>
  | ((args: Record<string, unknown>) => Response | Record<string, unknown>);
const j = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const asResponse = (a: Response | Record<string, unknown>) =>
  a instanceof Response ? a : j(200, a);

function world(
  over: {
    ctx?: Record<string, unknown>;
    rpc?: Record<string, Answer>;
    razorpay?: (method: string, path: string, body: unknown) => Response | "network";
  } = {},
) {
  const wrapper = new LocalKekWrapper(
    Uint8Array.from(atob(KEK), (c) => c.charCodeAt(0)),
    "dev-1",
    "dev",
  );
  const rpcCalls: { name: string; args: Record<string, unknown>; raw: string }[] = [];
  const rzCalls: { method: string; path: string; body: unknown; raw: string }[] = [];
  const logs: Record<string, unknown>[] = [];
  const ids = { acc: 0 };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const raw = String(init?.body ?? "");
    if (url.includes("/rest/v1/rpc/")) {
      const name = url.split("/rpc/")[1] as string;
      const args = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      rpcCalls.push({ name, args, raw });
      const o = over.rpc?.[name];
      if (o !== undefined) return asResponse(typeof o === "function" ? o(args) : o);
      switch (name) {
        case "linked_account_begin":
          return j(200, { ...ctxBase(), ...(over.ctx ?? {}) });
        case "linked_account_action":
          return j(200, {
            created: true,
            status: "intended",
            wire_key: "la" + "0".repeat(32),
            epoch: 1,
          });
        case "linked_account_record":
          return j(200, { ok: true });
        case "linked_account_finish":
          return j(200, { ok: true, state: (args.p_to_state as string | null) ?? "creating" });
        case "kyc_decrypt_grant": {
          const field = args.p_field as "pan" | "bank_account";
          const value = field === "pan" ? PAN : ACCT_NO;
          const blob = await encryptKycValue(wrapper, { field, sellerId: SELLER }, value);
          return j(200, {
            granted: true,
            field,
            enc: btoa(String.fromCharCode(...blob)),
            key_id: "dev-1",
            last4: value.slice(-4),
            bank_account_id: field === "bank_account" ? BANK_ID : null,
          });
        }
      }
      return j(404, { message: "not_found" });
    }
    const u = new URL(url);
    const method = String(init?.method ?? "GET");
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    rzCalls.push({ method, path: u.pathname, body: parsed, raw });
    if (over.razorpay) {
      const r = over.razorpay(method, u.pathname, parsed);
      if (r === "network") throw new TypeError("network down");
      return r;
    }
    if (method === "POST" && u.pathname === "/v2/accounts")
      return j(200, { id: "acc_NewAccount01" });
    if (method === "POST" && u.pathname.endsWith("/stakeholders"))
      return j(200, { id: "sth_NewHolder01" });
    if (method === "POST" && u.pathname.endsWith("/products"))
      return j(200, { id: "prd_NewProduct01" });
    if (method === "PATCH")
      return j(200, { id: "prd_NewProduct01", activation_status: "under_review" });
    if (method === "GET")
      return j(200, {
        id: "prd_NewProduct01",
        activation_status: "under_review",
        requirements: [],
      });
    return j(404, { error: { code: "BAD_REQUEST_ERROR", description: "no route" } });
  }) as unknown as typeof fetch;
  void ids;
  const deps: Deps = { getEnv: () => BASE_ENV, fetch: fetchImpl, log: (e) => logs.push(e) };
  return { handle: createHandler(deps), rpcCalls, rzCalls, logs, deps };
}

async function call(
  w: ReturnType<typeof world>,
  opts: { body?: string; bearer?: string; token?: string | null; purpose?: string } = {},
) {
  const body = opts.body ?? JSON.stringify({ seller_id: SELLER, request_id: REQUEST_ID });
  const headers: Record<string, string> = {
    authorization: `Bearer ${opts.bearer ?? SERVICE}`,
    "content-type": "application/json",
  };
  const token =
    opts.token === undefined
      ? await signInternalToken({ secret: INTERNAL, purpose: opts.purpose ?? PURPOSE, body })
      : opts.token;
  if (token) headers[INTERNAL_AUTH_HEADER] = token;
  const res = await w.handle(
    new Request("https://f.example/razorpay-link-seller", { method: "POST", headers, body }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const finishArgs = (w: ReturnType<typeof world>) =>
  w.rpcCalls.filter((c) => c.name === "linked_account_finish").map((c) => c.args);
const rzPosts = (w: ReturnType<typeof world>) => w.rzCalls.filter((c) => c.method !== "GET");

describe("who may call", () => {
  it("refuses a missing, wrong-purpose or wrong-body token, a wrong bearer and a non-POST, before anything else happens", async () => {
    const w = world();
    expect((await call(w, { token: null })).status).toBe(401);
    expect((await call(w, { purpose: "other-function" })).status).toBe(401);
    expect((await call(w, { bearer: "not-the-service-key" })).status).toBe(401);
    const other = await signInternalToken({ secret: INTERNAL, purpose: PURPOSE, body: "{}" });
    expect((await call(w, { token: other })).status).toBe(401);
    expect((await w.handle(new Request("https://f.example/x", { method: "GET" }))).status).toBe(
      405,
    );
    expect(w.rpcCalls).toHaveLength(0);
    expect(w.rzCalls).toHaveLength(0);
  });
  it("refuses a replayed token, a bad body and a body that is too large", async () => {
    const w = world();
    const body = JSON.stringify({ seller_id: SELLER, request_id: REQUEST_ID });
    const token = await signInternalToken({ secret: INTERNAL, purpose: PURPOSE, body });
    expect((await call(w, { body, token })).status).toBe(200);
    expect((await call(w, { body, token })).status).toBe(401);
    expect(
      (await call(w, { body: JSON.stringify({ seller_id: "nope", request_id: REQUEST_ID }) }))
        .status,
    ).toBe(400);
    expect(
      (await call(w, { body: JSON.stringify({ seller_id: SELLER, request_id: "x" }) })).status,
    ).toBe(400);
    expect((await call(w, { body: "x".repeat(2000) })).status).toBe(413);
  });
  it("fails closed with 500 when a setting is missing or a live key is used", async () => {
    for (const env of [
      { ...BASE_ENV, INTERNAL_FUNCTION_HMAC_SECRET: "short" },
      { ...BASE_ENV, RAZORPAY_KEY_ID: "rzp_live_abcdef123456" },
      { ...BASE_ENV, APP_ENV: "" },
      { ...BASE_ENV, SUPABASE_SERVICE_ROLE_KEY: "" },
    ]) {
      const w = world();
      const h = createHandler({ ...w.deps, getEnv: () => env });
      const res = await h(new Request("https://f.example/x", { method: "POST", body: "{}" }));
      expect(res.status).toBe(500);
    }
  });
});

describe("a full run", () => {
  it("creates account, stakeholder, product, sends the bank and reads the status", async () => {
    const w = world();
    const r = await call(w);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, outcome: "done", state: "under_review" });
    expect(w.rzCalls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/accounts",
      "POST /v2/accounts/acc_NewAccount01/stakeholders",
      "POST /v2/accounts/acc_NewAccount01/products",
      "PATCH /v2/accounts/acc_NewAccount01/products/prd_NewProduct01",
      "GET /v2/accounts/acc_NewAccount01/products/prd_NewProduct01",
    ]);
    expect(w.rzCalls[0]!.raw).toContain(PAN);
    expect(w.rzCalls[3]!.raw).toContain(ACCT_NO);
    const records = w.rpcCalls
      .filter((c) => c.name === "linked_account_record")
      .map((c) => [c.args.p_step, c.args.p_outcome, c.args.p_provider_id]);
    expect(records).toEqual([
      ["account", "done", "acc_NewAccount01"],
      ["stakeholder", "done", "sth_NewHolder01"],
      ["product", "done", "prd_NewProduct01"],
      ["bank", "done", null],
    ]);
    expect(finishArgs(w)).toEqual([
      expect.objectContaining({ p_to_state: "under_review", p_error_code: null }),
    ]);
  });

  it("never lets the PAN, the account number, the email, the phone, a key or a secret reach a database call or a log line", async () => {
    const w = world();
    await call(w);
    const sentToDb =
      w.rpcCalls
        .filter((c) => c.name !== "kyc_decrypt_grant")
        .map((c) => c.raw)
        .join("\n") +
      w.rpcCalls
        .filter((c) => c.name === "kyc_decrypt_grant")
        .map((c) => c.raw)
        .join("\n");
    for (const secret of [PAN, ACCT_NO, EMAIL, PHONE, "9876543210", KEY_SECRET, INTERNAL, KEK]) {
      expect(sentToDb).not.toContain(secret);
      expect(JSON.stringify(w.logs)).not.toContain(secret);
    }
    expect(JSON.stringify(w.logs)).not.toContain(SERVICE);
  });

  it("never returns a secret or provider id in the answer", async () => {
    const w = world();
    const r = await call(w);
    const s = JSON.stringify(r.body);
    for (const secret of [PAN, ACCT_NO, EMAIL, PHONE, "acc_NewAccount01"])
      expect(s).not.toContain(secret);
  });

  it("maps provider states to ours and keeps field codes only", async () => {
    for (const [status, state, reason] of [
      ["activated", "activated", null],
      ["suspended", "suspended", "provider_suspended"],
      ["rejected", "rejected", "provider_rejected"],
      ["needs_clarification", "needs_clarification", "provider_needs_info"],
      ["requested", "under_review", null],
    ] as const) {
      const w = world({
        ctx: {
          pa_account_id: "acc_Existing0001",
          pa_stakeholder_id: "sth_Existing0001",
          pa_product_id: "prd_Existing0001",
          bank_account_id_sent: BANK_ID,
        },
        razorpay: () =>
          j(200, {
            activation_status: status,
            requirements: [
              {
                field_reference: "kyc.pan",
                reason_code: "document_missing",
                resolution_url: "https://x",
                description: "free text 123456789012",
              },
            ],
          }),
      });
      await call(w);
      const f = finishArgs(w)[0]!;
      expect(f).toMatchObject({ p_to_state: state, p_reason: reason });
      if (state === "needs_clarification")
        expect(f.p_requirements).toEqual([{ field: "kyc.pan", code: "document_missing" }]);
      expect(JSON.stringify(f)).not.toContain("free text");
    }
  });
});

describe("resume and partial failure", () => {
  it("a run that finds the account and stakeholder already stored creates only the product", async () => {
    const w = world({
      ctx: { pa_account_id: "acc_Existing0001", pa_stakeholder_id: "sth_Existing0001" },
    });
    await call(w);
    expect(rzPosts(w).map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v2/accounts/acc_Existing0001/products",
      "PATCH /v2/accounts/acc_Existing0001/products/prd_NewProduct01",
    ]);
  });
  it("with everything created and the bank already sent it only reads the status (a poll-like run)", async () => {
    const w = world({
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
        bank_account_id_sent: BANK_ID,
      },
    });
    await call(w);
    expect(w.rzCalls.map((c) => c.method)).toEqual(["GET"]);
    expect(w.rpcCalls.some((c) => c.name === "kyc_decrypt_grant")).toBe(false);
  });
  it("sends the bank again when staff asked for a resubmission, or when a different verified bank exists", async () => {
    const ids = {
      pa_account_id: "acc_Existing0001",
      pa_stakeholder_id: "sth_Existing0001",
      pa_product_id: "prd_Existing0001",
    };
    for (const extra of [
      { bank_account_id_sent: BANK_ID, resubmit: true },
      { bank_account_id_sent: "c4000000-0000-7000-8000-0000000000b9" },
    ]) {
      const w = world({ ctx: { ...ids, ...extra } });
      await call(w);
      expect(rzPosts(w).map((c) => c.method)).toEqual(["PATCH"]);
    }
  });
  it("without a verified bank it still creates the account and product, then waits in awaiting_bank without decrypting any bank value", async () => {
    const w = world({ ctx: { bank: null } });
    await call(w);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "awaiting_bank",
      p_reason: "bank_missing",
    });
    expect(
      w.rpcCalls.filter((c) => c.name === "kyc_decrypt_grant").map((c) => c.args.p_field),
    ).toEqual(["pan"]);
    expect(rzPosts(w).some((c) => c.method === "PATCH")).toBe(false);
  });
  it("an earlier intent that never got an answer is UNKNOWN: no second POST, no blind retry", async () => {
    const w = world({
      rpc: {
        linked_account_action: {
          created: false,
          status: "intended",
          wire_key: "la" + "0".repeat(32),
        },
      },
    });
    const r = await call(w);
    expect(rzPosts(w)).toHaveLength(0);
    expect(r.body).toMatchObject({ outcome: "stopped", code: "outcome_unknown" });
    expect(w.rpcCalls.find((c) => c.name === "linked_account_record")!.args).toMatchObject({
      p_step: "account",
      p_outcome: "unknown",
    });
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "outcome_unknown",
    });
  });
  it("a lost answer (network error) is recorded UNKNOWN and the call is not repeated", async () => {
    const w = world({ razorpay: () => "network" });
    const r = await call(w);
    expect(rzPosts(w)).toHaveLength(1);
    expect(r.body).toMatchObject({ outcome: "stopped", code: "outcome_unknown" });
    expect(w.rpcCalls.find((c) => c.name === "linked_account_record")!.args).toMatchObject({
      p_outcome: "unknown",
      p_code: "outcome_unknown",
    });
  });
  it("a 5xx answer is also UNKNOWN (the provider may have created it)", async () => {
    const w = world({ razorpay: () => j(502, { error: { code: "SERVER_ERROR" } }) });
    await call(w);
    expect(rzPosts(w)).toHaveLength(1);
    expect(finishArgs(w)[0]).toMatchObject({ p_error_code: "outcome_unknown" });
  });
  it("a 429 is a definite no: recorded failed, retried later", async () => {
    const w = world({ razorpay: () => j(429, { error: { code: "BAD_REQUEST_ERROR" } }) });
    await call(w);
    expect(w.rpcCalls.find((c) => c.name === "linked_account_record")!.args).toMatchObject({
      p_outcome: "failed",
      p_code: "rate_limited",
    });
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "provider_rate_limited",
      p_retry_after_seconds: 300,
    });
  });
  it("the account exists but the stakeholder call fails definitely: the account id is kept and the next run resumes", async () => {
    const w = world({
      razorpay: (m, p) =>
        p.endsWith("/stakeholders")
          ? j(400, { error: { code: "BAD_REQUEST_ERROR", description: "bad pan" } })
          : j(200, { id: "acc_NewAccount01" }),
    });
    await call(w);
    const rec = w.rpcCalls
      .filter((c) => c.name === "linked_account_record")
      .map((c) => [c.args.p_step, c.args.p_outcome]);
    expect(rec).toEqual([
      ["account", "done"],
      ["stakeholder", "failed"],
    ]);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "provider_refused",
    });
  });
});

describe("what the seller must fix", () => {
  it("an email that already exists at the provider needs staff (attach the account found there)", async () => {
    const w = world({
      razorpay: () =>
        j(400, {
          error: { code: "BAD_REQUEST_ERROR", description: "Account already exists for the email" },
        }),
    });
    const r = await call(w);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "needs_clarification",
      p_reason: "email_conflict",
    });
    expect(r.body).toMatchObject({ outcome: "stopped" });
  });
  it("a missing, malformed or company PAN stops before any provider call", async () => {
    const cases: [Record<string, unknown>, string][] = [[{ pan_present: false }, "pan_missing"]];
    for (const [ctx, reason] of cases) {
      const w = world({ ctx });
      await call(w);
      expect(w.rzCalls).toHaveLength(0);
      expect(finishArgs(w)[0]).toMatchObject({
        p_to_state: "needs_clarification",
        p_reason: reason,
      });
    }
  });
  it("a PAN the database cannot find is pan_missing; a malformed or company PAN never reaches the provider", async () => {
    const w1 = world({ rpc: { kyc_decrypt_grant: j(400, { message: "not_found" }) } });
    await call(w1);
    expect(finishArgs(w1)[0]).toMatchObject({ p_reason: "pan_missing" });
    for (const [pan, reason] of [
      ["abc", "pan_malformed"],
      [COMPANY_PAN, "pan_not_individual"],
    ] as const) {
      const wrapper = new LocalKekWrapper(
        Uint8Array.from(atob(KEK), (c) => c.charCodeAt(0)),
        "dev-1",
        "dev",
      );
      const blob = await encryptKycValue(wrapper, { field: "pan", sellerId: SELLER }, pan);
      const w = world({
        rpc: {
          kyc_decrypt_grant: j(200, {
            granted: true,
            field: "pan",
            enc: btoa(String.fromCharCode(...blob)),
            key_id: "dev-1",
            last4: "234F",
          }),
        },
      });
      await call(w);
      expect(w.rzCalls).toHaveLength(0);
      expect(finishArgs(w)[0]).toMatchObject({
        p_to_state: "needs_clarification",
        p_reason: reason,
      });
    }
  });
  it("a missing or pseudo email, a missing address and a missing phone each name their reason", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ owner: { email: null, phone_e164: PHONE } }, "email_missing"],
      [{ owner: { email: "9999900001@phone.internal", phone_e164: PHONE } }, "email_missing"],
      [{ owner: { email: EMAIL, phone_e164: null } }, "phone_missing"],
      [{ address: null }, "address_missing"],
      [
        {
          address: {
            address: { line1: "12 Market Road", city: "Jaipur", state_code: "99" },
            pincode: "302001",
          },
        },
        "address_missing",
      ],
    ];
    for (const [ctx, reason] of cases) {
      const w = world({ ctx });
      await call(w);
      expect(w.rzCalls).toHaveLength(0);
      expect(finishArgs(w)[0]).toMatchObject({
        p_to_state: "needs_clarification",
        p_reason: reason,
      });
    }
  });
  it("an unconfigured profile (category, subcategory, business type) is a stop with a long backoff, not a guess", async () => {
    const w = world({
      ctx: { config: { category: null, subcategory: null, business_type: null } },
    });
    await call(w);
    expect(w.rzCalls).toHaveLength(0);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "profile_not_configured",
      p_retry_after_seconds: 3600,
    });
  });
  it("a malformed bank number or IFSC is bank_malformed and is never sent", async () => {
    const w = world({
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
      },
      rpc: {},
    });
    const bad = world({
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
        bank: { id: BANK_ID, holder: "A", ifsc: "BAD", last4: "9012" },
      },
    });
    await call(w);
    await call(bad);
    expect(rzPosts(w)).toHaveLength(1);
    expect(rzPosts(bad)).toHaveLength(0);
    expect(finishArgs(bad)[0]).toMatchObject({
      p_to_state: "needs_clarification",
      p_reason: "bank_malformed",
    });
  });
  it("the provider refusing the bank is bank_refused, with the failed intent recorded", async () => {
    const w = world({
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
      },
      razorpay: (m) =>
        m === "PATCH"
          ? j(400, { error: { code: "BAD_REQUEST_ERROR", description: "invalid ifsc" } })
          : j(200, { activation_status: "under_review" }),
    });
    await call(w);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "needs_clarification",
      p_reason: "bank_refused",
    });
  });
});

describe("limits, refusals and a seller who is gone", () => {
  it("a decrypt cap is an answer: back off two minutes, no provider call, nothing thrown", async () => {
    const w = world({ rpc: { kyc_decrypt_grant: { granted: false, reason: "rate_limited" } } });
    const r = await call(w);
    expect(r.status).toBe(200);
    expect(w.rzCalls).toHaveLength(0);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "decrypt_rate_limited",
      p_retry_after_seconds: 120,
    });
  });
  it("the database refusing the decrypt (seller not allowed) backs off and calls nothing", async () => {
    const w = world({ rpc: { kyc_decrypt_grant: j(400, { message: "invalid_state" }) } });
    await call(w);
    expect(w.rzCalls).toHaveLength(0);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "decrypt_rpc_rejected",
    });
  });
  it("no lease, a closed seller or a switched-off feature: not_eligible, and nothing else is called", async () => {
    for (const code of ["invalid_state", "not_found"]) {
      const w = world({ rpc: { linked_account_begin: j(400, { message: code }) } });
      const r = await call(w);
      expect(r.body).toMatchObject({ ok: true, outcome: "not_eligible", code });
      expect(w.rpcCalls.map((c) => c.name)).toEqual(["linked_account_begin"]);
      expect(w.rzCalls).toHaveLength(0);
    }
  });
  it("a seller closed between begin and the first step stops quietly", async () => {
    const w = world({ rpc: { linked_account_action: j(400, { message: "invalid_state" }) } });
    const r = await call(w);
    expect(rzPosts(w)).toHaveLength(0);
    expect(r.body).toMatchObject({ ok: true, outcome: "stopped" });
  });
  it("a status the table does not allow is kept as illegal_move for staff, not applied", async () => {
    const w = world({
      rpc: {
        linked_account_finish: (a) =>
          a.p_to_state === "activated"
            ? j(400, { message: "invalid_state" })
            : { ok: true, state: "creating" },
      },
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
        bank_account_id_sent: BANK_ID,
      },
      razorpay: () => j(200, { activation_status: "activated" }),
    });
    const r = await call(w);
    expect(r.body).toMatchObject({ outcome: "stopped", code: "illegal_move" });
    expect(finishArgs(w)[1]).toMatchObject({ p_to_state: null, p_error_code: "illegal_move" });
  });
  it("the status read failing is provider_unavailable with a backoff (the GET is safe to repeat)", async () => {
    const w = world({
      ctx: {
        pa_account_id: "acc_Existing0001",
        pa_stakeholder_id: "sth_Existing0001",
        pa_product_id: "prd_Existing0001",
        bank_account_id_sent: BANK_ID,
      },
      razorpay: () => j(503, {}),
    });
    await call(w);
    expect(finishArgs(w)[0]).toMatchObject({
      p_to_state: "failed",
      p_error_code: "provider_unavailable",
      p_retry_after_seconds: 600,
    });
  });
  it("an unusable answer from the database is a 502 with no detail (the lease expires and the run resumes)", async () => {
    const w = world({ rpc: { linked_account_begin: { nonsense: true } } });
    const r = await call(w);
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: "run_failed" });
  });
});

describe("payload helpers", () => {
  it("checkPan separates individuals, other holders and bad shapes", () => {
    expect(checkPan(PAN)).toBe("ok");
    expect(checkPan(COMPANY_PAN)).toBe("not_individual");
    expect(checkPan("abcpe1234f")).toBe("ok");
    expect(checkPan("ABCPE1234")).toBe("malformed");
    expect(checkPan("")).toBe("malformed");
  });
  it("usableEmail refuses pseudo and malformed addresses", () => {
    expect(usableEmail(EMAIL)).toBe(EMAIL);
    expect(usableEmail("a@b.internal")).toBeNull();
    expect(usableEmail("not an email")).toBeNull();
    expect(usableEmail(null)).toBeNull();
  });
  it("accountInputs names the first missing thing", () => {
    const c = parseContext(ctxBase())!;
    expect("reason" in accountInputs(c, PAN)).toBe(false);
    expect(accountInputs({ ...c, owner: { email: null, phone_e164: PHONE } }, PAN)).toEqual({
      reason: "email_missing",
    });
  });
  it("mapActivation and requirementsFrom are strict", () => {
    expect(mapActivation("nonsense")).toBeNull();
    expect(mapActivation(undefined)).toBeNull();
    expect(
      requirementsFrom({
        requirements: [
          { field_reference: 1, reason_code: "x" },
          { field_reference: "a", reason_code: "b", url: "http://x" },
        ],
      }),
    ).toEqual([{ field: "a", code: "b" }]);
    expect(requirementsFrom(null)).toEqual([]);
  });
  it("classifyAccountRefusal reads only the public description", () => {
    expect(classifyAccountRefusal("email already exists")).toBe("email_conflict");
    expect(classifyAccountRefusal("reference_id already used")).toBe("duplicate_account");
    expect(classifyAccountRefusal("bad")).toBe("provider_refused");
    expect(classifyAccountRefusal(null)).toBe("provider_refused");
  });
  it("parseContext rejects an answer of the wrong shape", () => {
    expect(parseContext(null)).toBeNull();
    expect(parseContext({ seller_id: SELLER })).toBeNull();
  });
});
