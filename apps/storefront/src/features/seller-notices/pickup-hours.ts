// Pickup hours (migration 0234): one short plain line per weekday, written by the shop. Pure helper, safe for server and client code.
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type PickupHours = Partial<Record<Weekday, string>>;

/** Reads the `pickup_hours` object of get_shop and delivery_offer. Absent, null or odd shapes give null; unknown days are ignored. */
export function parsePickupHours(v: unknown): PickupHours | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: PickupHours = {};
  for (const d of WEEKDAYS) {
    const x = o[d];
    if (typeof x === "string" && x.trim() !== "" && x.length <= 40) out[d] = x;
  }
  return Object.keys(out).length > 0 ? out : null;
}
