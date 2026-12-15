"use server";

// Returns Server Actions. The browser has already put the photos in the private return-evidence bucket and sends only their names.
// Inputs are validated before the RPC and the database repeats every check; the customer comes from the token. Only stable error codes
// go back. A note is personal text and is never logged.
import { callRpc, rec, RpcError, str } from "../../lib/rpc";
import { isUuid, validateInput } from "./core";
import type { CancelReturnResult, RequestReturnResult, ReturnRequestInput } from "./types";

const codeOf = (e: unknown) => (e instanceof RpcError ? e.code : "network");

/** Asks for a return (api.request_return). The same key replays the same request, so a retry is safe. */
export async function requestReturn(input: ReturnRequestInput): Promise<RequestReturnResult> {
  if (!validateInput(input)) return { status: "error", code: "invalid_input" };
  try {
    const o = rec(
      await callRpc("request_return", {
        p_shipment_id: input.shipmentId,
        p_lines: input.lines.map((l) => ({
          order_item_id: l.orderItemId,
          qty: l.qty,
          reason_code: l.reasonCode,
        })),
        p_choice: input.choice,
        p_note: input.note.trim() === "" ? null : input.note.trim(),
        p_photos: input.photos,
        p_key: input.key,
      }),
      "return",
    );
    return { status: "ok", returnId: str(o["return_id"], "return_id") };
  } catch (e) {
    return { status: "error", code: codeOf(e) };
  }
}

/** Cancels my own return while it is still allowed (api.cancel_my_return). */
export async function cancelReturn(id: string, reason: string): Promise<CancelReturnResult> {
  const r = reason.trim();
  if (!isUuid(id) || r.length > 300) return { status: "error", code: "invalid_input" };
  try {
    await callRpc("cancel_my_return", { p_id: id, p_reason: r === "" ? null : r });
    return { status: "ok" };
  } catch (e) {
    return { status: "error", code: codeOf(e) };
  }
}
