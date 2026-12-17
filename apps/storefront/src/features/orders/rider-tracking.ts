import "server-only";
import { arr, callRpc, optStr, rec, RpcError, str } from "../../lib/rpc";

// Rider-delivery tracking for the signed-in customer (api.my_delivery_tracking, migration 0182). Never cached.
// The database returns no fare, partner id, phone or failure code; this file keeps it that way (a fixed set of keys is read).

export type RiderTracking = {
  shipmentId: string;
  status: string;
  tracking: { status: string; trackingUrl: string | null; riderLabel: string | null } | null;
  events: { status: string; at: string; note: string | null }[];
};

export function parseRiderTracking(raw: unknown): RiderTracking {
  const o = rec(raw, "tracking");
  const t = o["tracking"];
  const tr = t == null ? null : rec(t, "tracking.tracking");
  const url = tr ? optStr(tr["tracking_url"], "tracking_url") : null;
  return {
    shipmentId: str(o["shipment_id"], "shipment_id"),
    status: str(o["status"], "status"),
    tracking: tr
      ? {
          status: str(tr["status"], "status"),
          // only an https link is ever rendered
          trackingUrl: url && url.startsWith("https://") ? url : null,
          riderLabel: optStr(tr["rider_label"], "rider_label"),
        }
      : null,
    events: arr(o["events"] ?? [], "events").map((e) => {
      const x = rec(e, "event");
      return {
        status: str(x["status"], "status"),
        at: str(x["at"], "at"),
        note: optStr(x["note"], "note"),
      };
    }),
  };
}

/** One shipment's rider tracking, or null when it cannot be read (the order page stays usable without it). */
export async function getRiderTracking(shipmentId: string): Promise<RiderTracking | null> {
  try {
    return parseRiderTracking(await callRpc("my_delivery_tracking", { p_shipment_id: shipmentId }));
  } catch (e) {
    if (e instanceof RpcError) return null;
    throw e;
  }
}
