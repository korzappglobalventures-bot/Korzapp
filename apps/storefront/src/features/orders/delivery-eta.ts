import "server-only";
import { callRpc, RpcError } from "../../lib/rpc";

// The shop's expected delivery window for a SELF drop that is out for delivery (migration 0236, api.my_delivery_etas). Never cached.
// It is the shop's own estimate, not a promise. Any failure means "no window": the order page never breaks on it.

export type DeliveryEta = { shipmentId: string; from: string; to: string };

const ISO = /^\d{4}-\d{2}-\d{2}T/;

export function parseDeliveryEtas(raw: unknown): DeliveryEta[] {
  if (!Array.isArray(raw)) return [];
  const out: DeliveryEta[] = [];
  for (const e of raw) {
    if (typeof e !== "object" || e === null) continue;
    const o = e as Record<string, unknown>;
    const id = o["shipment_id"];
    const from = o["from"];
    const to = o["to"];
    if (
      typeof id === "string" &&
      typeof from === "string" &&
      typeof to === "string" &&
      ISO.test(from) &&
      ISO.test(to) &&
      Date.parse(to) > Date.parse(from)
    ) {
      out.push({ shipmentId: id, from, to });
    }
  }
  return out;
}

export async function getDeliveryEtas(orderId: string): Promise<DeliveryEta[]> {
  try {
    return parseDeliveryEtas(await callRpc("my_delivery_etas", { p_order_id: orderId }));
  } catch (e) {
    if (e instanceof RpcError) return [];
    throw e;
  }
}
