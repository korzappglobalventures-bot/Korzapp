// When the install banner may show. Pure, so it can be unit tested (DESIGN.md: cap repeated
// prompts and honour dismissal).

export const DISMISS_KEY = "korza.install.dismissed";
export const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

// Never interrupt the buying flow: cart, checkout, orders and payment pages.
const QUIET_PREFIXES = ["/cart", "/checkout", "/orders", "/pay"];

function stripLocale(pathname: string): string {
  return pathname === "/hi" ? "/" : pathname.startsWith("/hi/") ? pathname.slice(3) : pathname;
}

export function isQuietPath(pathname: string): boolean {
  const path = stripLocale(pathname);
  return QUIET_PREFIXES.some((p) => path === p || path.startsWith(p + "/"));
}

/** `stored` is the raw localStorage value (a timestamp in ms) or null. */
export function isDismissed(stored: string | null, now: number): boolean {
  if (!stored) return false;
  const at = Number(stored);
  return Number.isFinite(at) && at <= now && now - at < DISMISS_MS;
}

export function isIos(userAgent: string): boolean {
  return /iPad|iPhone|iPod/.test(userAgent);
}
