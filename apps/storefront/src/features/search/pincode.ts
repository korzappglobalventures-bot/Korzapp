// The visitor's pincode for search: pure helpers (no server-only import, unit tested). Six digits, the first one 1 to 9.
export const PINCODE_COOKIE = "korza_pincode";
/**
 * A readable copy of the pincode the visitor CHOSE (six digits, area level, nothing about the person). The httpOnly cookie above stays
 * the one the server trusts; this copy lets the static header show the pincode and the static home rails decide whether to ask for
 * delivery words, with no request. Set and cleared together with the httpOnly cookie.
 */
export const PINCODE_FLAG_COOKIE = "korza_pin";
export const PINCODE_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

/** "560 001" or " 560001 " -> "560001"; anything that is not a 6-digit pincode (first digit 1 to 9) -> null. */
export function parsePincode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.replace(/\s+/g, "");
  return /^[1-9][0-9]{5}$/.test(v) ? v : null;
}

const SEGMENT = /^[A-Za-z0-9%][A-Za-z0-9._~%!$&'()*+,;=:@-]*$/;
/** "%2e%2e" is ".." once the browser decodes it. */
function isDots(segment: string): boolean {
  try {
    const d = decodeURIComponent(segment);
    return d === "." || d === "..";
  } catch {
    return true;
  }
}

const BLOCKED_FIRST_SEGMENT = new Set(["api", "auth"]);

/**
 * Where a pincode form sends the visitor back to: a page of THIS site (English or under /hi), never another host. The path is a
 * list of plain segments (no empty segment, so no "//", and none starts with "." or "_", so no ".." and no "_next"), the query has
 * no space, backslash or "#", and the route handlers /api and /auth are not pages. Anything else -> the search page.
 */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/search";
  const q = value.indexOf("?");
  const path = q === -1 ? value : value.slice(0, q);
  const query = q === -1 ? "" : value.slice(q + 1);
  if (!path.startsWith("/") || !/^[^\s\\#]*$/.test(query)) return "/search";
  if (path === "/" || path === "/hi") return value;
  const segments = path.slice(1).split("/");
  if (segments[0] === "hi") segments.shift();
  if (segments.length === 0 || !segments.every((s) => SEGMENT.test(s) && !isDots(s)))
    return "/search";
  if (BLOCKED_FIRST_SEGMENT.has(segments[0] ?? "")) return "/search";
  return value;
}

/** Pages that already carry their own full pincode box (so the header does not repeat an error there). */
export function pageHasPincodeBox(pathname: string): boolean {
  const p = pathname.replace(/^\/hi(?=\/|$)/, "");
  return /^\/(search|account\/wishlist|(?:p|c|shop)\/[^/]+)\/?$/.test(p);
}

/** The readable copy of the chosen pincode, from a `document.cookie` string; null when absent or not a pincode. */
export function readPincodeFlag(cookieString: string): string | null {
  for (const part of cookieString.split("; ")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === PINCODE_FLAG_COOKIE) return parsePincode(part.slice(i + 1));
  }
  return null;
}

/**
 * True when a `document.cookie` string carries a Supabase session cookie (`sb-<ref>-auth-token`, possibly chunked as `.0`, `.1`).
 * Only a hint that the visitor is signed in, so the home rails may ask the server whether a default address gives a pincode; the
 * server still checks the session itself.
 */
export function hasSessionHint(cookieString: string): boolean {
  return cookieString.split("; ").some((part) => /^sb-[^=]+-auth-token(\.\d+)?=./.test(part));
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
