import "server-only";
import { createAnonClient } from "../../lib/supabase/anon";

// The delivery modes a shop offers to ONE pincode, each with its fee, for the product page (api.product_delivery_options, 0222). Read from the
// same rule as checkout. Not cached (the pincode is the visitor's own). A failed or malformed read gives no list: the card keeps its plain text.

export const DELIVERY_MODES = ["SELF", "PICKUP", "HYPERLOCAL", "COURIER"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
export type DeliveryModeOffer = {
  mode: DeliveryMode;
  feePaise: number;
  freeAbovePaise: number | null;
};

/** Pure: the modes of a database answer, in its order; an unknown mode or a malformed entry is dropped. */
export function parseDeliveryOptions(data: unknown): DeliveryModeOffer[] {
  if (typeof data !== "object" || data === null) return [];
  const modes = (data as { modes?: unknown }).modes;
  if (!Array.isArray(modes)) return [];
  const out: DeliveryModeOffer[] = [];
  for (const m of modes) {
    const o = m as { mode?: unknown; fee_paise?: unknown; free_above_paise?: unknown };
    if (!(DELIVERY_MODES as readonly string[]).includes(o.mode as string)) continue;
    if (typeof o.fee_paise !== "number" || !Number.isFinite(o.fee_paise) || o.fee_paise < 0)
      continue;
    const free =
      typeof o.free_above_paise === "number" && o.free_above_paise > 0 ? o.free_above_paise : null;
    out.push({ mode: o.mode as DeliveryMode, feePaise: o.fee_paise, freeAbovePaise: free });
  }
  return out;
}

export async function getDeliveryOptions(
  sellerId: string,
  pincode: string,
): Promise<DeliveryModeOffer[]> {
  try {
    const { data, error } = await createAnonClient()
      .schema("api")
      .rpc("product_delivery_options", { p_seller_id: sellerId, p_pincode: pincode });
    if (error) return [];
    return parseDeliveryOptions(data);
  } catch {
    return [];
  }
}
