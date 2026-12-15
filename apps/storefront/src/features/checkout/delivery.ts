// Delivery choice at checkout (migration 0109, PRD 5.9, Part A). Pure helpers, no server code: the database
// (parties.delivery_offer) decides what is offered; this file only shapes it for the screen and builds the
// p_delivery payload. place_order re-checks everything, so a wrong guess here can never place a wrong order.
//
// Not here on purpose: no fee, no promise date, no cancelling (Part B / PRD 5.10, [TBD]).

export type DeliveryMode = "SELF" | "PICKUP";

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
};

export type DeliveryView = {
  addressId: string;
  pincode: string;
  /** Every shop in the cart can be served. */
  ok: boolean;
  sellers: DeliveryOffer[];
};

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
