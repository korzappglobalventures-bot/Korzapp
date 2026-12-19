"use server";

// The customer's answer to "the delivery failed" (api.courier_reply_ndr, migration 0212). No free text is collected (the privacy export does not cover it yet, C-213).
import { isLocale, type Locale } from "@korza/i18n";
import { redirect } from "next/navigation";
import { RpcError, callRpc } from "../../lib/rpc";
import { localePath } from "../catalog/paths";
import type { CourierReplyState } from "./action-types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function replyCourierQuestion(
  _prev: CourierReplyState,
  formData: FormData,
): Promise<CourierReplyState> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const orderId = formData.get("order");
  const shipmentId = formData.get("shipment");
  const answer = formData.get("answer");
  const bad = (code: string): CourierReplyState => ({ status: "error", code, seq: Date.now() });
  if (typeof orderId !== "string" || !UUID.test(orderId)) return bad("invalid_input");
  if (typeof shipmentId !== "string" || !UUID.test(shipmentId)) return bad("invalid_input");
  if (answer !== "reattempt" && answer !== "return") return bad("invalid_input");

  const orderPath = localePath(locale, `/orders/${orderId}`);
  let code: string | null = null;
  try {
    await callRpc("courier_reply_ndr", {
      p_shipment_id: shipmentId,
      p_action: answer,
      p_note: null,
    });
  } catch (e) {
    code = e instanceof RpcError ? e.code : "network";
  }
  if (code === null || code === "invalid_state") redirect(orderPath);
  if (code === "not_authenticated")
    redirect(`${localePath(locale, "/login")}?next=${encodeURIComponent(orderPath)}`);
  return bad(code);
}
