// What a card says about delivery to the visitor's pincode. Pure: the states come from api.delivery_availability (0141), which
// answers from the one rule (parties.delivery_offer); the words are chosen here and never claim more than the rule says.
import type { SearchT } from "./search-t";

export const DELIVERY_STATES = [
  "delivers",
  "area_unlisted",
  "pickup_only",
  "rider_possible",
  "not_available",
] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
export type DeliveryTone = "ok" | "warn" | "muted";
export type CardDelivery = { label: string; tone: DeliveryTone };

export function isDeliveryState(v: unknown): v is DeliveryState {
  return typeof v === "string" && (DELIVERY_STATES as readonly string[]).includes(v);
}

const TONE: Record<DeliveryState, DeliveryTone> = {
  delivers: "ok",
  area_unlisted: "muted",
  pickup_only: "muted",
  rider_possible: "muted",
  not_available: "warn",
};

/** Plain words for one card. A state we do not know gives no label (never a wrong one). */
export function deliveryFor(t: SearchT, state: unknown, pincode: string): CardDelivery | null {
  if (!isDeliveryState(state)) return null;
  const label = {
    delivers: () => t("delivery.delivers", { pincode }),
    area_unlisted: () => t("delivery.areaUnlisted", { pincode }),
    pickup_only: () => t("delivery.pickupOnly", { pincode }),
    rider_possible: () => t("delivery.riderPossible", { pincode }),
    not_available: () => t("delivery.notAvailable", { pincode }),
  }[state]();
  return { label, tone: TONE[state] };
}
