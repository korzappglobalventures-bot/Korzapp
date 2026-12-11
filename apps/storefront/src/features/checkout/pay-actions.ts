"use server";

// Complete or fail a MOCK payment for the customer's own prepaid order (dev and test only).
//   1. api.create_payment_intent(order, 'pay:{order}')   -- idempotent; reopens an intent that failed earlier
//   2. api.dev_simulate_payment(order, 'captured' | 'failed')   -- refuses unless the database carries the dev marker
//   3. captured -> redirect to /orders/{id}?paid=1; failed -> stay on the pay page with an inline message
// The order stays pending_payment after a failure, so the customer can pay again until the hold runs out.
import { isLocale, type Locale } from "@korza/i18n";
import { redirect } from "next/navigation";
import { callRpc, rec, RpcError, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { localePath } from "../catalog/paths";
import { mockPaymentsEnabled } from "./mock-payments";
import type { PayState } from "./pay-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function err(code: string): PayState {
  return { status: "error", code, seq: Date.now() };
}

export async function payOrder(_prev: PayState, formData: FormData): Promise<PayState> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const orderId = formData.get("orderId");
  const outcome = formData.get("outcome");
  if (
    typeof orderId !== "string" ||
    !UUID.test(orderId) ||
    (outcome !== "captured" && outcome !== "failed")
  ) {
    return err("invalid_input");
  }
  if (!mockPaymentsEnabled()) return err("not_found");

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims) {
    const back = localePath(locale, `/pay/${orderId}`);
    redirect(`${localePath(locale, "/login")}?next=${encodeURIComponent(back)}`);
  }

  let result: string;
  try {
    await callRpc("create_payment_intent", {
      p_order_id: orderId,
      p_idempotency_key: `pay:${orderId}`,
    });
    const res = rec(
      await callRpc("dev_simulate_payment", { p_order_id: orderId, p_outcome: outcome }),
      "dev_simulate_payment response",
    );
    result = str(res["result"], "result");
  } catch (e) {
    return err(e instanceof RpcError ? e.code : "network");
  }

  if (outcome === "failed") {
    return result === "failed" ? { status: "failed", seq: Date.now() } : err("generic");
  }
  if (result !== "captured") return err("generic");
  redirect(`${localePath(locale, `/orders/${orderId}`)}?paid=1`);
}
