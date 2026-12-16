// The visitor's pincode for search: pure helpers (no server-only import, unit tested). Six digits, the first one 1 to 9.
export const PINCODE_COOKIE = "korza_pincode";
/** A plain, readable flag that says "this visitor chose a pincode" (the pincode itself stays in the httpOnly cookie), so the static pages only ask for delivery words when there is something to ask. */
export const PINCODE_FLAG_COOKIE = "korza_pin";
export const PINCODE_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

/** "560 001" or " 560001 " -> "560001"; anything that is not a 6-digit pincode (first digit 1 to 9) -> null. */
export function parsePincode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.replace(/\s+/g, "");
  return /^[1-9][0-9]{5}$/.test(v) ? v : null;
}

/**
 * Where a pincode form sends the visitor back to: only a search, product, category or shop page of this site (en or hi); anything else
 * -> the search page. A product slug starts with a letter, digit or "%" so "/p/.." can never pass.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/search";
  if (
    !/^\/(hi\/)?(search|account\/wishlist|(?:p|c|shop)\/[A-Za-z0-9%][A-Za-z0-9._~%-]*)(\?[^\s\\#]*)?$/.test(
      value,
    )
  )
    return "/search";
  return value;
}

/** The same address with the pincode error flag set or cleared. */
export function withPincodeError(returnTo: string, on: boolean): string {
  const [path = "/search", query = ""] = returnTo.split("?");
  const p = new URLSearchParams(query);
  p.delete("pinerr");
  if (on) p.set("pinerr", "1");
  const qs = p.toString();
  return qs ? `${path}?${qs}` : path;
}
