import "server-only";
import { createAnonClient } from "../../lib/supabase/anon";
import { isDeliveryState, type DeliveryState } from "./delivery-state";

// Delivery to the visitor's pincode for one page of cards: ONE read for the whole list (api.delivery_availability, migration
// 0141), never one per card. Not cached (the pincode is the visitor's own and the key space is large); the read is a few
// small lookups. A failed read gives NO labels: the cards still render, they just say nothing about delivery.

const MAX_IDS = 100; // the function's limit

/** Seller id -> delivery state, for the sellers the database answered for. Empty on any failure. */
export async function getCardDelivery(
  pincode: string,
  sellerIds: readonly string[],
): Promise<Map<string, DeliveryState>> {
  const out = new Map<string, DeliveryState>();
  const ids = [...new Set(sellerIds)].sort().slice(0, MAX_IDS);
  if (ids.length === 0) return out;
  try {
    const { data, error } = await createAnonClient()
      .schema("api")
      .rpc("delivery_availability", { p_pincode: pincode, p_seller_ids: ids });
    if (error || !data || typeof data !== "object") return out;
    const items = (data as { items?: unknown }).items;
    if (!Array.isArray(items)) return out;
    for (const it of items) {
      const o = it as { seller_id?: unknown; state?: unknown };
      if (typeof o.seller_id === "string" && isDeliveryState(o.state))
        out.set(o.seller_id, o.state);
    }
  } catch {
    // no labels
  }
  return out;
}
