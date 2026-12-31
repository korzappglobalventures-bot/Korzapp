import "server-only";
import { callRpc, num, rec } from "../../lib/rpc";

/**
 * What the signed-in customer still owes from a repeat-cancellation fee on a cancelled COD order (migration 0297).
 * The database adds it to the cash of the next cash-on-delivery order; this read only lets checkout say so first.
 * A failed read is "nothing shown", never an error: the server adds the debt either way.
 */
export async function getCancelFeeDebtPaise(): Promise<number> {
  try {
    const raw = rec(await callRpc("my_cancel_fee_debt", {}), "cancel_fee_debt");
    const v = num(raw["owed_paise"], "owed_paise");
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}
