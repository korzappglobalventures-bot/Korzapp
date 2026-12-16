import "server-only";
import type { Locale } from "@korza/i18n";
import { getCardDelivery } from "./card-delivery";
import { deliveryFor, type CardDelivery } from "./delivery-state";
import { PincodeBox } from "./pincode-box";
import { readPincode, type KnownPincode } from "./pincode-server";
import { searchT } from "./search-t";

// Delivery words for the cards of a category or shop page, and the pincode form above them. The page body is already a
// request-time hole (slug and ?page= are runtime data), so reading the visitor's own pincode here costs the page nothing; the
// catalogue reads inside stay cached and shared. ONE availability read per page of cards, none without a pincode, and a failed
// read means no labels (the cards still render).

export type ListDelivery = { known: KnownPincode | null; delivery: Map<string, CardDelivery> };

export async function getListDelivery(
  locale: Locale,
  items: readonly { seller: { id: string } }[],
): Promise<ListDelivery> {
  const known = await readPincode();
  const delivery = new Map<string, CardDelivery>();
  if (!known || items.length === 0) return { known, delivery };
  const t = searchT(locale);
  const states = await getCardDelivery(
    known.pincode,
    items.map((p) => p.seller.id),
  );
  for (const [sellerId, st] of states) {
    const d = deliveryFor(t, st, known.pincode);
    if (d) delivery.set(sellerId, d);
  }
  return { known, delivery };
}

/** The "deliver to pincode" form for a listing page. `returnTo` is this page's own path (see safeReturnTo). */
export function ListPincode({
  locale,
  known,
  returnTo,
  invalid,
  scope = "many",
}: {
  locale: Locale;
  known: KnownPincode | null;
  returnTo: string;
  invalid: boolean;
  /** "one" = a single shop (shop page): the hint talks about this shop, not about shops in general. */
  scope?: "many" | "one";
}) {
  const t = searchT(locale);
  return (
    <div className="max-w-xl">
      <PincodeBox
        returnTo={returnTo}
        pincode={known}
        invalid={invalid}
        t={t}
        {...(scope === "one" ? { hint: t("pincode.hintProduct") } : {})}
      />
    </div>
  );
}
