import "server-only";
import { arr, bool, callRpc, optStr, rec, str } from "../../lib/rpc";
import type { DeliveryMode, DeliveryOffer, DeliveryView } from "./delivery";

// The per-shop delivery answer for one address (api.checkout_preview(p_address_id), migration 0109).
// Never cached: it carries the customer's address. Throws RpcError (not_found for an address that is not theirs).

const MODES: readonly string[] = ["SELF", "PICKUP"];

function parseMode(v: unknown): DeliveryMode {
  const s = str(v, "mode");
  if (!MODES.includes(s)) throw new Error(`unexpected delivery mode ${s}`);
  return s as DeliveryMode;
}

export function parseDelivery(preview: unknown): DeliveryView | null {
  const d = rec(preview, "preview")["delivery"];
  if (d == null) return null;
  const o = rec(d, "delivery");
  const sellers: DeliveryOffer[] = arr(o["sellers"], "delivery.sellers").map((raw) => {
    const s = rec(raw, "delivery seller");
    const recommended = s["recommended"];
    return {
      sellerId: str(s["seller_id"], "seller_id"),
      sellerName: str(s["seller_name"] ?? "", "seller_name"),
      offered: arr(s["offered"], "offered").map(parseMode),
      recommended: recommended == null ? null : parseMode(recommended),
      reason: optStr(s["reason"], "reason"),
      selfReason: optStr(s["self_reason"], "self_reason"),
      zonesNotSet: bool(s["zones_not_set"], "zones_not_set"),
      slots: arr(s["slots"] ?? [], "slots").map((x) => {
        const sl = rec(x, "slot");
        return {
          index: Number(sl["index"]),
          label: str(sl["label"], "label"),
          from: str(sl["from"], "from"),
          to: str(sl["to"], "to"),
        };
      }),
      cutoffTime: optStr(s["cutoff_time"], "cutoff_time"),
      earliestDay: optStr(s["earliest_day"], "earliest_day"),
      lastDay: optStr(s["last_day"], "last_day"),
    };
  });
  return {
    addressId: str(o["address_id"], "address_id"),
    pincode: str(o["pincode"], "pincode"),
    ok: bool(o["ok"], "ok"),
    sellers,
  };
}

/** The delivery options of the signed-in cart for this address, or null when the preview carries none. */
export async function getDeliveryFor(addressId: string): Promise<DeliveryView | null> {
  return parseDelivery(await callRpc("checkout_preview", { p_address_id: addressId }));
}
