"use server";

// The Server Action behind "Where should we send your refund?". Order of work:
//   1. check the input (typed twice, patterns);
//   2. Edge Function encrypt-refund-field with the customer's own token -> {enc, last4, key_id};
//   3. api.set_return_refund_destination with the ciphertext and last four only.
// The plain value exists only in this request: it is never logged, stored or returned, and only stable error codes go back.
import { supabaseEnv } from "../../lib/env";
import { callRpc, RpcError } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { isUuid } from "./core";
import { checkDestination, type DestinationInput, type SaveDestinationResult } from "./destination";

const FUNCTION_CODES: Record<string, string> = {
  invalid_upi: "invalid_upi",
  invalid_account_number: "invalid_account",
  invalid_input: "invalid_input",
  not_editable: "invalid_state",
  not_found: "not_found",
  not_authenticated: "not_found",
};

async function encrypt(
  returnId: string,
  kind: "upi" | "bank",
  value: string,
): Promise<{ ok: true; enc: string; last4: string; keyId: string } | { ok: false; code: string }> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, code: "not_found" };
  const { url, publishableKey } = supabaseEnv();
  try {
    const res = await fetch(`${url}/functions/v1/encrypt-refund-field`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        apikey: publishableKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({ return_id: returnId, kind, value }),
      cache: "no-store",
    });
    let json: Record<string, unknown> = {};
    try {
      const j: unknown = await res.json();
      if (typeof j === "object" && j !== null && !Array.isArray(j))
        json = j as Record<string, unknown>;
    } catch {
      /* not JSON: keep {} */
    }
    if (res.status === 200) {
      const { enc, last4, key_id: keyId } = json;
      if (typeof enc === "string" && typeof last4 === "string" && typeof keyId === "string")
        return { ok: true, enc, last4, keyId };
      return { ok: false, code: "unavailable" };
    }
    const code = typeof json["error"] === "string" ? (json["error"] as string) : "";
    return { ok: false, code: FUNCTION_CODES[code] ?? "unavailable" };
  } catch {
    return { ok: false, code: "network" };
  }
}

/** Saves (or replaces) the customer's refund destination for one cash-on-delivery return. */
export async function saveRefundDestination(
  input: DestinationInput,
): Promise<SaveDestinationResult> {
  if (!isUuid(input.returnId) || (input.kind !== "upi" && input.kind !== "bank"))
    return { status: "error", code: "invalid_input" };
  const checked = checkDestination(input);
  if (!checked.ok) return { status: "error", code: checked.code };
  const enc = await encrypt(input.returnId, input.kind, checked.value);
  if (!enc.ok) return { status: "error", code: enc.code };
  try {
    await callRpc("set_return_refund_destination", {
      p_id: input.returnId,
      p_kind: input.kind,
      p_enc: enc.enc,
      p_key_id: enc.keyId,
      p_last4: enc.last4,
      p_ifsc: checked.ifsc,
      p_holder_name: checked.holderName,
    });
    return { status: "ok" };
  } catch (e) {
    return { status: "error", code: e instanceof RpcError ? e.code : "network" };
  }
}
