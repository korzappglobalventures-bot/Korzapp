import { describe, expect, it, vi } from "vitest";
import { createHandler } from "./handler.ts";
import { hmacSha256Hex, orderReceipt } from "../_shared/razorpay-http.ts";

const SB = "https://proj.supabase.co";
const ORDER = "b4700000-0000-7000-8000-0000000000d1";
const INTENT = "b4700000-0000-7000-8000-0000000000e1";
const USER = "b4700000-0000-7000-8000-0000000000a1";
const KEY_SECRET = "fake_key_secret_for_tests_only";
const ENV = {
  SUPABASE_URL: SB,
  SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-key",
  ALLOWED_ORIGINS: "https://shop.example.com",
  RAZORPAY_KEY_ID: "rzp_test_AbCdEf123456",
  RAZORPAY_KEY_SECRET: KEY_SECRET,
  APP_ENV: "dev",
};

const jsonRes = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const dbError = (code: string) => jsonRes(400, { message: code });

interface Opts {
  env?: Record<string, string>;
  ctx?: Record<string, unknown> | Response;
  begin?: Record<string, unknown> | Response;
  getOrder?: Response | Error;
  postOrder?: Response | Error;
  byReceipt?: Response | Error;
  payment?: Response | Error;
  fastBegin?: Record<string, unknown> | Response;
  fastApply?: Record<string, unknown> | Response;
  plan?: Record<string, unknown> | Response;
}

function setup(o: Opts = {}) {
  const logs: Record<string, unknown>[] = [];
  const calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] =
    [];
  const out = (r: Response | Error | Record<string, unknown> | undefined, dflt: Response) => {
    if (r instanceof Error) throw r;
    if (r instanceof Response) return r.clone();
    if (r) return jsonRes(200, r);
    return dflt.clone();
  };
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({
      url,
      method: init?.method ?? "GET",
      body,
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    if (url.includes("/rpc/payment_order_context"))
      return out(
        o.ctx,
        jsonRes(200, {
          user_id: USER,
          intent_id: INTENT,
          order_id: ORDER,
          intent_status: "created",
          provider: "razorpay",
          amount_paise: 50000,
          pa_order_id: null,
          attempt_no: 1,
          seconds_left: 840,
          prepaid_open: true,
        }),
      );
    if (url.includes("/rpc/payment_order_begin"))
      return out(
        o.begin,
        jsonRes(200, {
          intent_id: INTENT,
          attempt_no: 1,
          pa_order_id: null,
          action_status: "intended",
        }),
      );
    if (url.includes("/rpc/payment_order_transfers_attached")) return jsonRes(200, null);
    if (url.includes("/rpc/payment_order_transfers"))
      return out(o.plan, jsonRes(200, { model: "none" }));
    if (url.includes("/rpc/payment_order_attach")) return jsonRes(200, { ok: true });
    if (url.includes("/rpc/payment_order_bump")) return jsonRes(200, { attempt_no: 2 });
    if (url.includes("/rpc/payment_order_resolve")) return jsonRes(200, { status: "failed" });
    if (url.includes("/rpc/payment_fastpath_begin"))
      return out(
        o.fastBegin,
        jsonRes(200, {
          user_id: USER,
          intent_id: INTENT,
          pa_order_id: "order_OURS",
          amount_paise: 50000,
          intent_status: "created",
        }),
      );
    if (url.includes("/rpc/payment_fastpath_apply"))
      return out(o.fastApply, jsonRes(200, { result: "captured", order_status: "confirmed" }));
    if (url.startsWith("https://api.razorpay.com/v1/orders?receipt") || url.includes("/v1/orders?"))
      return out(o.byReceipt, jsonRes(200, { items: [] }));
    if (url.endsWith("/v1/orders") && init?.method === "POST")
      return out(o.postOrder, jsonRes(200, { id: "order_NEW1", amount: 50000, currency: "INR" }));
    if (url.includes("/v1/orders/"))
      return out(
        o.getOrder,
        jsonRes(200, { id: "order_OLD1", amount: 50000, currency: "INR", status: "created" }),
      );
    if (url.includes("/v1/payments/"))
      return out(
        o.payment,
        jsonRes(200, {
          id: "pay_1",
          order_id: "order_OURS",
          amount: 50000,
          status: "captured",
          method: "upi",
        }),
      );
    throw new Error("unexpected url " + url);
  });
  const handle = createHandler({
    getEnv: () => o.env ?? ENV,
    fetch: fetchMock as unknown as typeof fetch,
    log: (e) => logs.push(e),
    newRequestId: () => "req-1",
  });
  const names = () =>
    calls.map((c) =>
      c.url.replace(SB + "/rest/v1/rpc/", "rpc:").replace("https://api.razorpay.com", "rz:"),
    );
  return { handle, calls, logs, names };
}

const post = (
  body: unknown,
  headers: Record<string, string> = { authorization: "Bearer user-jwt" },
) =>
  new Request("https://fn.example/create-payment-order", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

describe("create-payment-order: create", () => {
  it("creates the order from OUR amount, with the compact receipt and only our intent in notes, and returns only the order id and the public key id", async () => {
    const s = setup();
    const res = await s.handle(
      post({ action: "create", order_id: ORDER, amount: 1, amount_paise: 1 }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["key_id", "razorpay_order_id", "seconds_left"]);
    expect(body["razorpay_order_id"]).toBe("order_NEW1");
    expect(body["key_id"]).toBe("rzp_test_AbCdEf123456");
    expect(JSON.stringify(body)).not.toContain(KEY_SECRET);
    const create = s.calls.find((c) => c.url.endsWith("/v1/orders") && c.method === "POST")!;
    expect(create.body).toEqual({
      amount: 50000, // the database amount; the client's "amount: 1" was never read
      currency: "INR",
      receipt: orderReceipt(INTENT, 1),
      notes: { korza_intent_id: INTENT },
    });
    expect((create.body as { receipt: string }).receipt.length).toBeLessThanOrEqual(40);
    const attach = s.calls.find((c) => c.url.includes("payment_order_attach"))!;
    expect(attach.body).toMatchObject({
      p_provider_order_id: "order_NEW1",
      p_attempt_no: 1,
      p_key_mode: "test",
    });
    expect(s.names().indexOf("rpc:payment_order_context")).toBeLessThan(
      s.names().indexOf("rpc:payment_order_begin"),
    );
  });

  it("the caller's own JWT reaches the context call; the service key reaches the writers and never the context", async () => {
    const s = setup();
    await s.handle(post({ order_id: ORDER }));
    const ctx = s.calls.find((c) => c.url.includes("payment_order_context"))!;
    expect(ctx.headers["authorization"]).toBe("Bearer user-jwt");
    const begin = s.calls.find((c) => c.url.includes("payment_order_begin"))!;
    expect(begin.headers["authorization"]).toBe("Bearer service-key");
  });

  it("reuses the Razorpay order on retry (no second POST)", async () => {
    const s = setup({ begin: { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_OLD1" } });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(((await res.json()) as { razorpay_order_id: string }).razorpay_order_id).toBe(
      "order_OLD1",
    );
    expect(s.calls.some((c) => c.method === "POST" && c.url.endsWith("/v1/orders"))).toBe(false);
  });

  it("an order that is already paid at Razorpay is not reused or replaced", async () => {
    const s = setup({
      begin: { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_OLD1" },
      getOrder: jsonRes(200, { id: "order_OLD1", amount: 50000, currency: "INR", status: "paid" }),
    });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_paid" });
    expect(s.calls.some((c) => c.method === "POST" && c.url.endsWith("/v1/orders"))).toBe(false);
  });

  it("a provider order with another amount is refused, not silently reused", async () => {
    const s = setup({
      begin: { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_OLD1" },
      getOrder: jsonRes(200, {
        id: "order_OLD1",
        amount: 49999,
        currency: "INR",
        status: "created",
      }),
    });
    expect((await s.handle(post({ order_id: ORDER }))).status).toBe(502);
  });

  it("an order Razorpay no longer knows is replaced under the next attempt number (new receipt)", async () => {
    let begins = 0;
    const seen: string[] = [];
    const handler = createHandler({
      getEnv: () => ENV,
      log: () => undefined,
      fetch: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        seen.push(url);
        if (url.includes("payment_order_context"))
          return jsonRes(200, {
            user_id: USER,
            intent_id: INTENT,
            intent_status: "created",
            provider: "razorpay",
            amount_paise: 50000,
            attempt_no: 1,
            seconds_left: 800,
          });
        if (url.includes("payment_order_transfers")) return jsonRes(200, { model: "none" });
        if (url.includes("payment_order_begin")) {
          begins++;
          return jsonRes(
            200,
            begins === 1
              ? { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_GONE" }
              : { intent_id: INTENT, attempt_no: 2, pa_order_id: null },
          );
        }
        if (url.includes("/v1/orders/order_GONE"))
          return jsonRes(400, {
            error: { code: "BAD_REQUEST_ERROR", description: "The id provided does not exist" },
          });
        if (url.includes("payment_order_bump")) return jsonRes(200, { attempt_no: 2 });
        if (url.endsWith("/v1/orders")) {
          expect(JSON.parse(String(init?.body))["receipt"]).toBe(orderReceipt(INTENT, 2));
          return jsonRes(200, { id: "order_NEW2", amount: 50000 });
        }
        if (url.includes("payment_order_attach")) {
          expect(JSON.parse(String(init?.body))).toMatchObject({
            p_attempt_no: 2,
            p_provider_order_id: "order_NEW2",
          });
          return jsonRes(200, {});
        }
        throw new Error("unexpected " + url);
      }) as typeof fetch,
    });
    const res = await handler(post({ order_id: ORDER }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { razorpay_order_id: string }).razorpay_order_id).toBe(
      "order_NEW2",
    );
    expect(seen.some((u) => u.includes("payment_order_bump"))).toBe(true);
  });

  describe("Route model (slice S5)", () => {
    const T1 = "11111111-1111-7111-8111-111111111111";
    const SH1 = "22222222-2222-7222-8222-222222222222";
    const routePlan = (extra: Record<string, unknown> = {}) => ({
      model: "route",
      ok: true,
      attached_order: null,
      transfers: [
        { transfer_id: T1, shipment_id: SH1, account: "acc_FAKE000000001", amount_paise: 45000 },
      ],
      ...extra,
    });

    it("the order carries one transfer per shipment, each ON HOLD, with our ids in the notes", async () => {
      const s = setup({ plan: routePlan() });
      expect((await s.handle(post({ order_id: ORDER }))).status).toBe(200);
      const create = s.calls.find((c) => c.url.endsWith("/v1/orders") && c.method === "POST")!;
      expect((create.body as { transfers: unknown }).transfers).toEqual([
        {
          account: "acc_FAKE000000001",
          amount: 45000,
          currency: "INR",
          on_hold: true,
          notes: { korza_transfer_id: T1, korza_shipment_id: SH1 },
        },
      ]);
      expect(s.names().indexOf("rpc:payment_order_transfers")).toBeLessThan(
        s.names().indexOf("rpc:payment_order_begin"),
      );
      expect(s.calls.find((c) => c.url.includes("payment_order_transfers_attached"))!.body).toEqual(
        {
          p_intent_id: INTENT,
          p_provider_order_id: "order_NEW1",
        },
      );
    });

    it("a plan the database cannot make refuses the order: no Razorpay call, never an order without its holds", async () => {
      const s = setup({ plan: { model: "route", ok: false, reason: "seller_not_linked" } });
      const res = await s.handle(post({ order_id: ORDER }));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "transfer_plan_unavailable" });
      expect(s.calls.some((c) => c.url.includes("api.razorpay.com"))).toBe(false);
    });

    it("an order stored without these transfers is not reused: a new attempt is made", async () => {
      const s = setup({
        plan: routePlan({ attached_order: null }),
        begin: { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_OLD1" },
      });
      // the fixture returns the same stored id again in round two, so only the first decision (bump, no reuse) is asserted
      await s.handle(post({ order_id: ORDER }));
      expect(s.calls.some((c) => c.url.includes("payment_order_bump"))).toBe(true);
    });

    it("an order that was attached with the current transfers is reused as before", async () => {
      const s = setup({
        plan: routePlan({ attached_order: "order_OLD1" }),
        begin: { intent_id: INTENT, attempt_no: 1, pa_order_id: "order_OLD1" },
      });
      const res = await s.handle(post({ order_id: ORDER }));
      expect(res.status).toBe(200);
      expect(s.calls.some((c) => c.method === "POST" && c.url.endsWith("/v1/orders"))).toBe(false);
      expect(s.calls.some((c) => c.url.includes("payment_order_bump"))).toBe(false);
    });
  });

  it("crash recovery: when the POST outcome is unknown the order is found by its receipt and attached", async () => {
    const s = setup({
      postOrder: new Error("socket closed"),
      byReceipt: jsonRes(200, {
        items: [{ id: "order_FOUND", receipt: orderReceipt(INTENT, 1), amount: 50000 }],
      }),
    });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { razorpay_order_id: string }).razorpay_order_id).toBe(
      "order_FOUND",
    );
    expect(s.names().some((n) => n.startsWith("rz:/v1/orders?receipt="))).toBe(true);
    expect(s.calls.find((c) => c.url.includes("payment_order_attach"))!.body).toMatchObject({
      p_provider_order_id: "order_FOUND",
    });
  });

  it("a found order with another amount is not accepted; the attempt is recorded as unknown (network) and the customer may retry", async () => {
    const s = setup({
      postOrder: new Error("socket closed"),
      byReceipt: jsonRes(200, {
        items: [{ id: "order_X", receipt: orderReceipt(INTENT, 1), amount: 1 }],
      }),
    });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "provider_unavailable" });
    expect(s.calls.find((c) => c.url.includes("payment_order_resolve"))!.body).toMatchObject({
      p_status: "unknown",
    });
  });

  it("a hard 400 from Razorpay is recorded as failed and is not retried", async () => {
    const s = setup({
      postOrder: jsonRes(400, { error: { code: "BAD_REQUEST_ERROR", description: "bad" } }),
    });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "provider_rejected" });
    expect(s.calls.find((c) => c.url.includes("payment_order_resolve"))!.body).toMatchObject({
      p_status: "failed",
      p_result_code: "BAD_REQUEST_ERROR",
    });
    expect(s.calls.filter((c) => c.method === "POST" && c.url.endsWith("/v1/orders"))).toHaveLength(
      1,
    );
  });

  it.each([
    ["not_found", 404],
    ["invalid_state", 409],
    ["order_expired", 410],
    ["no_payment_intent", 409],
  ])("a database refusal %s becomes %i and reaches no provider", async (code, status) => {
    const s = setup({ ctx: dbError(code) });
    const res = await s.handle(post({ order_id: ORDER }));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: code });
    expect(s.names().some((n) => n.startsWith("rz:"))).toBe(false);
  });

  it("prepaid.disabled and the model guard from the database are passed on and no provider is called", async () => {
    for (const [code, status] of [
      ["prepaid_disabled", 503],
      ["payment_model_not_approved", 403],
    ] as const) {
      const s = setup({ begin: dbError(code) });
      const res = await s.handle(post({ order_id: ORDER }));
      expect(res.status).toBe(status);
      expect(s.names().some((n) => n.startsWith("rz:"))).toBe(false);
    }
  });

  it("an intent of another provider (mock) is refused", async () => {
    const s = setup({
      ctx: {
        user_id: USER,
        intent_id: INTENT,
        intent_status: "created",
        provider: "mock",
        amount_paise: 50000,
        attempt_no: 1,
        seconds_left: 5,
      },
    });
    expect((await s.handle(post({ order_id: ORDER }))).status).toBe(409);
  });
});

describe("create-payment-order: request handling and configuration", () => {
  it("answers the browser preflight with the four headers supabase-js sends, only for an allowed origin", async () => {
    const s = setup();
    const ok = await s.handle(
      new Request("https://fn.example/x", {
        method: "OPTIONS",
        headers: { origin: "https://shop.example.com" },
      }),
    );
    expect(ok.status).toBe(204);
    const allow = ok.headers.get("access-control-allow-headers")!;
    for (const h of ["authorization", "apikey", "x-client-info", "content-type"])
      expect(allow).toContain(h);
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://shop.example.com");
    const bad = await s.handle(
      new Request("https://fn.example/x", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("refuses without a bearer token, a bad body, a bad order id, a big body and other methods", async () => {
    const s = setup();
    expect((await s.handle(post({ order_id: ORDER }, {}))).status).toBe(401);
    expect((await s.handle(post({ order_id: "nope" }))).status).toBe(400);
    expect((await s.handle(post({ order_id: ORDER, action: "other" }))).status).toBe(400);
    expect((await s.handle(post({ order_id: ORDER, pad: "x".repeat(3000) }))).status).toBe(413);
    expect((await s.handle(new Request("https://fn.example/x", { method: "GET" }))).status).toBe(
      405,
    );
    expect(s.calls).toHaveLength(0);
  });

  it("fails closed: missing settings, a LIVE key, and a test key in production all answer 500 without calling anything", async () => {
    for (const env of [
      { ...ENV, RAZORPAY_KEY_SECRET: "" },
      { ...ENV, RAZORPAY_KEY_ID: "rzp_live_AbCdEf123456" },
      { ...ENV, APP_ENV: "prod" },
      { ...ENV, APP_ENV: "" },
      { ...ENV, ALLOWED_ORIGINS: "*" },
    ]) {
      const s = setup({ env });
      const res = await s.handle(post({ order_id: ORDER }));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "server_misconfigured" });
      expect(s.calls).toHaveLength(0);
      expect(JSON.stringify(s.logs)).not.toContain("AbCdEf123456");
    }
  });

  it("never logs the key secret, the JWT, a signature or a request body", async () => {
    const s = setup({ postOrder: jsonRes(500, { error: { code: "SERVER_ERROR" } }) });
    await s.handle(post({ order_id: ORDER }));
    const all = JSON.stringify(s.logs);
    for (const secret of [KEY_SECRET, "user-jwt", "service-key", "anon-key", "korza_intent_id"])
      expect(all).not.toContain(secret);
  });
});

const sign = (order: string, pay: string) => hmacSha256Hex(KEY_SECRET, `${order}|${pay}`);
const confirmBody = async (over: Record<string, unknown> = {}) => ({
  action: "confirm",
  order_id: ORDER,
  razorpay_order_id: "order_OURS",
  razorpay_payment_id: "pay_1",
  razorpay_signature: await sign("order_OURS", "pay_1"),
  ...over,
});

describe("create-payment-order: confirm (the success-callback fast path)", () => {
  it("fetches the payment itself and applies it with the user id the database gave (never the browser's)", async () => {
    const s = setup();
    const res = await s.handle(post(await confirmBody({ user_id: "attacker", amount_paise: 1 })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "paid" });
    const apply = s.calls.find((c) => c.url.includes("payment_fastpath_apply"))!;
    expect(apply.body).toEqual({
      p_user_id: USER,
      p_order_id: ORDER,
      p_provider_order_id: "order_OURS",
      p_provider_payment_id: "pay_1",
      p_amount_paise: 50000,
      p_status: "captured",
      p_method: "upi",
    });
    expect(apply.headers["authorization"]).toBe("Bearer service-key");
    expect(
      s.calls.find((c) => c.url.includes("payment_fastpath_begin"))!.headers["authorization"],
    ).toBe("Bearer user-jwt");
  });

  it("a bad signature is refused before Razorpay is asked", async () => {
    const s = setup();
    const res = await s.handle(post(await confirmBody({ razorpay_signature: "0".repeat(64) })));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_signature" });
    expect(s.names().some((n) => n.startsWith("rz:"))).toBe(false);
    expect(s.names().some((n) => n.includes("fastpath_apply"))).toBe(false);
  });

  it("the signature is checked over OUR order id: a callback naming another order is refused even with a valid signature for it", async () => {
    const s = setup();
    const res = await s.handle(
      post(
        await confirmBody({
          razorpay_order_id: "order_OTHER",
          razorpay_signature: await sign("order_OTHER", "pay_1"),
        }),
      ),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "order_mismatch" });
    expect(s.names().some((n) => n.startsWith("rz:"))).toBe(false);
  });

  it("a payment that is not captured (authorized, failed) applies nothing and says pending", async () => {
    for (const status of ["authorized", "failed", "created"]) {
      const s = setup({
        payment: jsonRes(200, { id: "pay_1", order_id: "order_OURS", amount: 50000, status }),
      });
      const res = await s.handle(post(await confirmBody()));
      expect(((await res.json()) as { state: string }).state).toBe("pending");
      expect(s.names().some((n) => n.includes("fastpath_apply"))).toBe(false);
    }
  });

  it("check 1 (order), check 2 (amount) and check 4 (owner) are enforced by the database and surfaced; nothing is confirmed", async () => {
    for (const [code, status] of [
      ["fastpath_order_mismatch", 400],
      ["fastpath_amount_mismatch", 400],
      ["fastpath_not_owner", 403],
    ] as const) {
      const s = setup({ fastApply: dbError(code) });
      const res = await s.handle(post(await confirmBody()));
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: code });
    }
  });

  it("the payment's own order id is what is sent to the database (a payment of another order cannot ride our signature)", async () => {
    const s = setup({
      payment: jsonRes(200, {
        id: "pay_1",
        order_id: "order_SOMEONE_ELSE",
        amount: 50000,
        status: "captured",
        method: "card",
      }),
    });
    await s.handle(post(await confirmBody()));
    expect(s.calls.find((c) => c.url.includes("payment_fastpath_apply"))!.body).toMatchObject({
      p_provider_order_id: "order_SOMEONE_ELSE",
    });
  });

  it("rate limited answers 429 and does not reach Razorpay", async () => {
    const s = setup({ fastBegin: dbError("rate_limited") });
    const res = await s.handle(post(await confirmBody()));
    expect(res.status).toBe(429);
    expect(s.names().some((n) => n.startsWith("rz:"))).toBe(false);
  });

  it("results map to customer states: late capture, mismatch and duplicate go to review", async () => {
    const cases: [string, string][] = [
      ["cancelled_late_capture", "late"],
      ["amount_mismatch", "review"],
      ["duplicate_capture", "review"],
    ];
    for (const [result, state] of cases) {
      const s = setup({ fastApply: { result } });
      expect(
        ((await (await s.handle(post(await confirmBody()))).json()) as { state: string }).state,
      ).toBe(state);
    }
  });

  it("rejects missing fields", async () => {
    const s = setup();
    expect((await s.handle(post({ action: "confirm", order_id: ORDER }))).status).toBe(400);
  });
});
