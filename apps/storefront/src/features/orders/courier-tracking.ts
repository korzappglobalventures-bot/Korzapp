import "server-only";
import { arr, bool, callRpc, num, optStr, rec, RpcError, str } from "../../lib/rpc";

// Courier-delivery tracking for the signed-in customer (api.my_courier_tracking, migration 0212). Never cached.
// The database returns no fare, partner id or staff text; a fixed set of keys is read. Only an https tracking link is ever rendered.

export type CourierTracking = {
  shipmentId: string;
  status: string;
  awb: {
    code: string;
    courierName: string;
    status: string;
    trackingUrl: string | null;
    attempts: number;
  } | null;
  question: { canReply: boolean; replyBy: string | null; attemptNo: number } | null;
  events: { status: string; at: string; note: string | null }[];
};

export function parseCourierTracking(raw: unknown): CourierTracking {
  const o = rec(raw, "courier");
  const a = o["awb"] == null ? null : rec(o["awb"], "courier.awb");
  const n = o["ndr"] == null ? null : rec(o["ndr"], "courier.ndr");
  const url = a ? optStr(a["tracking_url"], "tracking_url") : null;
  return {
    shipmentId: str(o["shipment_id"], "shipment_id"),
    status: str(o["status"], "status"),
    awb: a
      ? {
          code: str(a["code"], "code"),
          courierName: str(a["courier_name"], "courier_name"),
          status: str(a["status"], "status"),
          trackingUrl: url && url.startsWith("https://") ? url : null,
          attempts: num(a["delivery_attempts"], "delivery_attempts"),
        }
      : null,
    question: n
      ? {
          canReply: bool(n["can_reply"], "can_reply"),
          replyBy: optStr(n["reply_by"], "reply_by"),
          attemptNo: num(n["attempt_no"], "attempt_no"),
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

/** One shipment's courier tracking, or null when it cannot be read (the order page stays usable without it). */
export async function getCourierTracking(shipmentId: string): Promise<CourierTracking | null> {
  try {
    return parseCourierTracking(
      await callRpc("my_courier_tracking", { p_shipment_id: shipmentId }),
    );
  } catch (e) {
    if (e instanceof RpcError) return null;
    throw e;
  }
}
