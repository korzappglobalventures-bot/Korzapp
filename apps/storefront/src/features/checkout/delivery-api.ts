import { parsePickupHours } from "../seller-notices/pickup-hours";
import "server-only";
import { arr, bool, callRpc, optStr, rec, str } from "../../lib/rpc";
import type { CheckoutSwitches, DeliveryMode, DeliveryOffer, DeliveryView } from "./delivery";

// The per-shop delivery answer for one address (api.checkout_preview(p_address_id), migration 0109).
// Never cached: it carries the customer's address. Throws RpcError (not_found for an address that is not theirs).

const MODES: readonly string[] = ["SELF", "PICKUP", "HYPERLOCAL", "COURIER"];

function parseMode(v: unknown): DeliveryMode {
  const s = str(v, "mode");
  if (!MODES.includes(s)) throw new Error(`unexpected delivery mode ${s}`);
  return s as DeliveryMode;
}

function parseFees(v: unknown): Partial<Record<DeliveryMode, number>> {
  if (v == null) return {};
  const o = rec(v, "fee_paise");
  const out: Partial<Record<DeliveryMode, number>> = {};
  for (const m of MODES) {
    const x = o[m];
    if (x == null) continue;
    const n = Number(x);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(`unexpected delivery fee for ${m}`);
    out[m as DeliveryMode] = n;
  }
  return out;
}

function parseHyperlocal(v: unknown): DeliveryOffer["hyperlocal"] {
  if (v == null) return null;
  const o = rec(v, "hyperlocal");
  const eta = o["eta_minutes"] == null ? null : Number(o["eta_minutes"]);
  return {
    state: str(o["state"], "hyperlocal.state"),
    etaMinutes: eta !== null && Number.isFinite(eta) ? eta : null,
  };
}

function parseCourier(v: unknown): DeliveryOffer["courier"] {
  if (v == null) return null;
  const o = rec(v, "courier");
  const days = o["eta_days"] == null ? null : Number(o["eta_days"]);
  return {
    state: str(o["state"], "courier.state"),
    etaDays: days !== null && Number.isFinite(days) ? days : null,
  };
}

function parseSwitches(preview: unknown): CheckoutSwitches | undefined {
  const sw = rec(preview, "preview")["switches"];
  if (sw == null) return undefined;
  const o = rec(sw, "switches");
  return {
    checkoutOpen: bool(o["checkout_open"], "checkout_open"),
    codAvailable: bool(o["cod_available"], "cod_available"),
    codBlockedShops: arr(o["cod_blocked_sellers"] ?? [], "cod_blocked_sellers").map((x) =>
      str(rec(x, "cod_blocked_seller")["seller_name"] ?? "", "seller_name"),
    ),
    prepaidBlockedShops: arr(o["prepaid_blocked_sellers"] ?? [], "prepaid_blocked_sellers").map(
      (x) => str(rec(x, "prepaid_blocked_seller")["seller_name"] ?? "", "seller_name"),
    ),
  };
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
      subtotalPaise: s["subtotal_paise"] == null ? null : Number(s["subtotal_paise"]),
      fees: parseFees(s["fee_paise"]),
      hyperlocal: parseHyperlocal(s["hyperlocal"]),
      courier: parseCourier(s["courier"]),
      pickupHours: parsePickupHours(s["pickup_hours"]),
    };
  });
  const switches = parseSwitches(preview);
  return {
    ...(switches ? { switches } : {}),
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
