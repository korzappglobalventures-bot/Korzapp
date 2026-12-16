"use server";
import { isLocale } from "@korza/i18n";
import { getCardDelivery } from "./card-delivery";
import { deliveryFor, type DeliveryTone } from "./delivery-state";
import { readPincode } from "./pincode-server";
import { searchT } from "./search-t";

// Delivery words for cards on pages that are static and shared (the home rails): the page renders without them and a small client
// loader asks here, once per page load, for every seller on the page. Validated first (locale, uuid shapes, at most 100 ids), no
// pincode means an empty answer, and any failure means no labels, never a wrong one.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_IDS = 100;

export type LoadedDelivery = Record<string, { label: string; tone: DeliveryTone }>;

export async function loadDeliveryLabels(
  locale: unknown,
  sellerIds: unknown,
): Promise<LoadedDelivery> {
  if (!isLocale(locale) || !Array.isArray(sellerIds)) return {};
  const ids = [
    ...new Set(sellerIds.filter((v): v is string => typeof v === "string" && UUID.test(v))),
  ].slice(0, MAX_IDS);
  if (ids.length === 0) return {};
  const known = await readPincode();
  if (!known) return {};
  const t = searchT(locale);
  const out: LoadedDelivery = {};
  for (const [sellerId, state] of await getCardDelivery(known.pincode, ids)) {
    const d = deliveryFor(t, state, known.pincode);
    if (d) out[sellerId] = d;
  }
  return out;
}
