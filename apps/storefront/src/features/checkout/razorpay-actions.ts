"use server";

// Server actions behind the Razorpay pay page. The browser never talks to Razorpay's API and never sees a secret:
//   startRazorpayPayment   api.create_payment_intent (idempotent, reopens a failed one) -> Edge Function create-payment-order {action:create}
//   confirmRazorpayPayment Edge Function {action:confirm} (the success-callback fast path; four checks run there and in the database)
//   readPaymentState       api.get_payment_state (polling; the webhook is what finally settles an order)
// The Edge Function is called with the signed-in user's token, so the database sees the real caller.
import { supabaseEnv } from "../../lib/env";
import { callRpc, rec, RpcError, num, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { UUID, parseCheckoutResult, type CheckoutResult } from "./razorpay-flow";

export type StartResult =
  | { ok: true; razorpayOrderId: string; keyId: string; secondsLeft: number }
  | { ok: false; code: string };
export type ConfirmResult =
  { ok: true; state: "paid" | "late" | "review" | "pending" } | { ok: false; code: string };
export type StateResult =
  | {
      ok: true;
      state: string;
      secondsLeft: number;
      marginSeconds: number;
      checkoutConfigId: string | null;
      amountPaise: number;
    }
  | { ok: false; code: string };

async function callFunction(
  body: Record<string, unknown>,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { status: 401, json: { error: "not_authenticated" } };
  const { url, publishableKey } = supabaseEnv();
  try {
    const res = await fetch(`${url}/functions/v1/create-payment-order`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        apikey: publishableKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    let json: Record<string, unknown> = {};
    try {
      const j: unknown = await res.json();
      if (typeof j === "object" && j !== null && !Array.isArray(j))
        json = j as Record<string, unknown>;
    } catch {
      /* non-JSON body: keep {} */
    }
    return { status: res.status, json };
  } catch {
    return { status: 0, json: {} };
  }
}

const codeOf = (r: { status: number; json: Record<string, unknown> }): string =>
  typeof r.json["error"] === "string"
    ? (r.json["error"] as string)
    : r.status === 0
      ? "network"
      : "generic";

export async function startRazorpayPayment(orderId: string): Promise<StartResult> {
  if (!UUID.test(orderId)) return { ok: false, code: "invalid_input" };
  try {
    await callRpc("create_payment_intent", {
      p_order_id: orderId,
      p_idempotency_key: `pay:${orderId}`,
    });
  } catch (e) {
    return { ok: false, code: e instanceof RpcError ? e.code : "network" };
  }
  const r = await callFunction({ action: "create", order_id: orderId });
  if (r.status !== 200) return { ok: false, code: codeOf(r) };
  const rid = r.json["razorpay_order_id"];
  const key = r.json["key_id"];
  const left = r.json["seconds_left"];
  if (typeof rid !== "string" || typeof key !== "string" || typeof left !== "number")
    return { ok: false, code: "generic" };
  return { ok: true, razorpayOrderId: rid, keyId: key, secondsLeft: left };
}

export async function confirmRazorpayPayment(
  orderId: string,
  result: CheckoutResult,
): Promise<ConfirmResult> {
  if (!UUID.test(orderId)) return { ok: false, code: "invalid_input" };
  const clean = parseCheckoutResult({ get: (k: string) => (result as Record<string, unknown>)[k] });
  if (!clean) return { ok: false, code: "invalid_input" };
  const r = await callFunction({ action: "confirm", order_id: orderId, ...clean });
  if (r.status !== 200) return { ok: false, code: codeOf(r) };
  const s = r.json["state"];
  if (s === "paid" || s === "late" || s === "review" || s === "pending")
    return { ok: true, state: s };
  return { ok: false, code: "generic" };
}

export async function readPaymentState(orderId: string): Promise<StateResult> {
  if (!UUID.test(orderId)) return { ok: false, code: "invalid_input" };
  try {
    const r = rec(await callRpc("get_payment_state", { p_order_id: orderId }), "get_payment_state");
    const cfg = r["checkout_config_id"];
    return {
      ok: true,
      state: str(r["state"], "state"),
      secondsLeft: num(r["seconds_left"] ?? 0, "seconds_left"),
      marginSeconds: num(r["timeout_margin_seconds"] ?? 60, "timeout_margin_seconds"),
      checkoutConfigId: typeof cfg === "string" && cfg ? cfg : null,
      amountPaise: num(r["amount_paise"] ?? 0, "amount_paise"),
    };
  } catch (e) {
    return { ok: false, code: e instanceof RpcError ? e.code : "network" };
  }
}
