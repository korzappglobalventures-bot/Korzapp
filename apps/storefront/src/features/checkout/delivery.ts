// Delivery choice at checkout (migration 0109, PRD 5.9, Part A). Pure helpers, no server code: the database
// (parties.delivery_offer) decides what is offered; this file only shapes it for the screen and builds the
// p_delivery payload. place_order re-checks everything, so a wrong guess here can never place a wrong order.
//
// The delivery fee (migration 0118, C-122) is read from the same answer: `fees` holds the fee of each offered mode for
// this shop, and the page adds the chosen mode's fee to the total it sends as the expected total. The database computes
// it (parties.delivery_fee); this file never works a fee out. Not here on purpose: no promise date, no cancelling.

import type { PickupHours } from "../seller-notices/pickup-hours";

export type DeliveryMode = "SELF" | "PICKUP" | "HYPERLOCAL" | "COURIER";

export type DeliverySlot = { index: number; label: string; from: string; to: string };

/** One shop's answer for the chosen address. `recommended === null` means the shop cannot deliver there. */
export type DeliveryOffer = {
  sellerId: string;
  sellerName: string;
  offered: DeliveryMode[];
  recommended: DeliveryMode | null;
  /** Why nothing is offered: outside_zone | all_zones_inactive | hyperlocal_only | no_delivery_set_up. */
  reason: string | null;
  /** Why home delivery is missing while pickup is offered: outside_zone | all_zones_inactive. */
  selfReason: string | null;
  zonesNotSet: boolean;
  slots: DeliverySlot[];
  /** "HH:MM" IST, or null. Orders placed at or after it can book from the next day. */
  cutoffTime: string | null;
  /** First and last bookable day ("YYYY-MM-DD", IST). Null unless home delivery is offered. */
  earliestDay: string | null;
  lastDay: string | null;
  /** The shop's items total, and the delivery fee per offered mode (paise). Empty before migration 0118: the fee is then 0. */
  subtotalPaise: number | null;
  fees: Partial<Record<DeliveryMode, number>>;
  /** Rider delivery (migration 0173): offered | quote_pending | unserviceable | no_pickup_point, or null when the shop does not use it. */
  hyperlocal?: { state: string; etaMinutes: number | null } | null | undefined;
  /** Courier delivery (migration 0211): offered | no_bands | weight_missing | too_heavy | unserviceable | no_pickup_point, or null when the shop does not use it. */
  courier?: { state: string; etaDays: number | null } | null | undefined;
  /** The shop's own pickup hours (migration 0234), present only when pickup is offered and hours were set. */
  pickupHours?: PickupHours | null | undefined;
};

/** What staff switched off (migration 0120). The server enforces it in place_order; this only lets the page say it first. */
export type CheckoutSwitches = {
  checkoutOpen: boolean;
  codAvailable: boolean;
  /** Names of shops in this cart that do not take cash on delivery right now. */
  codBlockedShops: string[];
  /** Names of shops in this cart that cannot take online payment right now (migration 0197, Route model only). Empty before 0197. */
  prepaidBlockedShops: string[];
};

export type DeliveryView = {
  /** Absent in an answer from before migration 0120: treated as "nothing is switched off". */
  switches?: CheckoutSwitches;
  addressId: string;
  pincode: string;
  /** Every shop in the cart can be served. */
  ok: boolean;
  sellers: DeliveryOffer[];
};

/** True when cash on delivery cannot be used for this cart (every shop, or at least one shop in it). */
export function codSwitchedOff(view: DeliveryView | null): boolean {
  const s = view?.switches;
  return s ? !s.codAvailable || s.codBlockedShops.length > 0 : false;
}

/** True when online payment cannot be used for this cart because at least one shop cannot take it yet. */
export function prepaidShopBlocked(view: DeliveryView | null): boolean {
  return (view?.switches?.prepaidBlockedShops.length ?? 0) > 0;
}

/** True when staff have stopped all new orders (maintenance mode). */
export function checkoutSwitchedOff(view: DeliveryView | null): boolean {
  return view?.switches ? !view.switches.checkoutOpen : false;
}

/** True while at least one shop's rider quote is still being fetched (the page asks again in a few seconds). */
export function riderQuotePending(view: DeliveryView | null): boolean {
  return view ? view.sellers.some((o) => o.hyperlocal?.state === "quote_pending") : false;
}

/** True when any shop will be delivered by a rider or a courier with these choices. Both are prepaid only (cash on delivery is refused). */
export function riderChosen(view: DeliveryView | null, choices: Choices): boolean {
  return view
    ? view.sellers.some((o) => {
        const m = effectiveMode(o, choices[o.sellerId]);
        return m === "HYPERLOCAL" || m === "COURIER";
      })
    : false;
}

/** What the customer picked for one shop. A missing mode means "the recommended one". */
export type SellerChoice = {
  mode?: DeliveryMode;
  slot?: { day: string; index: number };
};
export type Choices = Record<string, SellerChoice>;

/** The mode that will be used for this shop with this choice. */
export function effectiveMode(
  offer: DeliveryOffer,
  choice: SellerChoice | undefined,
): DeliveryMode | null {
  if (choice?.mode && offer.offered.includes(choice.mode)) return choice.mode;
  return offer.recommended;
}

/** The delivery fee of one shop for the mode that will be used (0 when nothing is offered or the answer carries no fee). */
export function shopFee(offer: DeliveryOffer, choice: SellerChoice | undefined): number {
  const mode = effectiveMode(offer, choice);
  return mode ? (offer.fees[mode] ?? 0) : 0;
}

/** The delivery fee of the whole order for these choices (paise). */
export function totalFee(view: DeliveryView | null, choices: Choices): number {
  if (!view) return 0;
  return view.sellers.reduce((n, o) => n + shopFee(o, choices[o.sellerId]), 0);
}

/** Days a slot can be booked, earliest first ("YYYY-MM-DD"). Empty when home delivery is not offered. */
export function slotDays(offer: DeliveryOffer): string[] {
  if (!offer.earliestDay || !offer.lastDay) return [];
  const out: string[] = [];
  const end = Date.parse(`${offer.lastDay}T00:00:00Z`);
  for (
    let t = Date.parse(`${offer.earliestDay}T00:00:00Z`);
    t <= end && out.length < 15;
    t += 86_400_000
  ) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** Slots of a day that have not started yet (IST). The database refuses a started slot too. */
export function bookableSlots(
  offer: DeliveryOffer,
  day: string,
  now: Date = new Date(),
): DeliverySlot[] {
  return offer.slots.filter((s) => Date.parse(`${day}T${s.from}:00+05:30`) > now.getTime());
}

/**
 * Keep only what is still valid for a fresh answer (the address changed, or the shop changed its settings):
 * drop a mode that is no longer offered, and a slot when the mode is no longer SELF, the slot is gone, or the
 * day is outside the window. Returns the same object when nothing changed.
 */
export function reconcileChoices(
  choices: Choices,
  view: DeliveryView | null,
  now: Date = new Date(),
): Choices {
  let changed = false;
  const next: Choices = {};
  for (const [sellerId, choice] of Object.entries(choices)) {
    const offer = view?.sellers.find((o) => o.sellerId === sellerId);
    if (!offer) {
      changed = true;
      continue;
    }
    const kept: SellerChoice = {};
    if (choice.mode && offer.offered.includes(choice.mode)) kept.mode = choice.mode;
    if (choice.slot && effectiveMode(offer, kept) === "SELF") {
      const { day, index } = choice.slot;
      if (
        slotDays(offer).includes(day) &&
        bookableSlots(offer, day, now).some((s) => s.index === index)
      ) {
        kept.slot = choice.slot;
      }
    }
    if (kept.mode !== choice.mode || kept.slot !== choice.slot) changed = true;
    if (kept.mode || kept.slot) next[sellerId] = kept;
  }
  return changed ? next : choices;
}

/** The p_delivery object, or null when the customer chose nothing (everything stays recommended). */
export function deliveryPayload(
  choices: Choices,
  view: DeliveryView | null,
): Record<string, SellerChoice> | null {
  if (!view) return null;
  const out: Record<string, SellerChoice> = {};
  for (const offer of view.sellers) {
    const c = choices[offer.sellerId];
    if (!c) continue;
    const entry: SellerChoice = {};
    if (c.mode && offer.offered.includes(c.mode)) entry.mode = c.mode;
    if (c.slot && effectiveMode(offer, c) === "SELF")
      entry.slot = { day: c.slot.day, index: c.slot.index };
    if (entry.mode || entry.slot) out[offer.sellerId] = entry;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Shops that cannot be served at this address. */
export function blockedOffers(view: DeliveryView | null): DeliveryOffer[] {
  return view ? view.sellers.filter((o) => o.recommended === null) : [];
}
