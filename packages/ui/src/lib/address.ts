// One order for address lines on invoices, labels and order pages (docs/DESIGN.md 3.1 seller identity, wave 1 T10).
// The jsonb snapshots differ by source: the order ship-to (0031/0041: name, phone_e164, line1, line2, landmark, city,
// state_code, pincode), the courier label `to` (name, line1, line2, city, pincode, phone), the seller warehouse and the
// minimal invoice customer snapshot (name, city, state, pincode). Never print Object.values of a snapshot: key order
// in jsonb is not the reading order, and ids (address_id) would leak onto paper.

export type AddressSnapshot = Record<string, unknown> | null | undefined;

const text = (v: unknown): string =>
  typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "";

const pick = (a: Record<string, unknown>, keys: readonly string[]): string => {
  for (const k of keys) {
    const v = text(a[k]);
    if (v) return v;
  }
  return "";
};

export interface AddressLinesOptions {
  /** Leave out the person's name (default true: include it). */
  includeName?: boolean;
  /** Leave out the phone (default true: include it). An invoice usually passes false. */
  includePhone?: boolean;
}

/**
 * Address lines in a fixed order: name, line 1, line 2, landmark, city, "state pincode", phone. Empty parts are
 * skipped; unknown keys (ids, coordinates) are ignored.
 *
 * @example addressLines(order.ship_to) // ["Asha Verma", "12 Station Road", "Near Clock Tower", "Kota", "RJ 324001", "+919999900001"]
 */
export function addressLines(
  snapshot: AddressSnapshot,
  options: AddressLinesOptions = {},
): string[] {
  if (!snapshot || typeof snapshot !== "object") return [];
  const a = snapshot;
  const { includeName = true, includePhone = true } = options;
  const statePin = [
    pick(a, ["state", "state_name", "state_code"]),
    pick(a, ["pincode", "pin", "postal_code"]),
  ]
    .filter(Boolean)
    .join(" ");
  return [
    includeName ? pick(a, ["name", "full_name", "contact_name"]) : "",
    pick(a, ["line1", "address_line1", "line_1"]),
    pick(a, ["line2", "address_line2", "line_2"]),
    pick(a, ["landmark"]),
    pick(a, ["city", "district"]),
    statePin,
    includePhone ? pick(a, ["phone", "phone_e164", "mobile"]) : "",
  ].filter(Boolean);
}
