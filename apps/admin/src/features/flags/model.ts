import type { Flag } from "./schema";

/** The switches the desk offers. A key is a naming choice; i18n ids avoid dots (use-intl reads dots as nesting). */
export const FLAG_IDS: Record<string, "checkout" | "cod" | "prepaid" | "coupons" | "banner"> = {
  "checkout.disabled": "checkout",
  "cod.disabled": "cod",
  "prepaid.disabled": "prepaid",
  "coupons.disabled": "coupons",
  "banner.maintenance": "banner",
};

export const BANNER_MAX = 280;

/** Only the flags the desk knows are shown (a flag added later appears with its own feature, not as a dead row). */
export function knownFlags(flags: Flag[]): Flag[] {
  const order = Object.keys(FLAG_IDS);
  return flags
    .filter((f) => f.key in FLAG_IDS)
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
}

/** "Stopped" for a kill switch that is applied, "Showing" for a banner that is on. */
export function flagState(f: Flag): "applied" | "clear" {
  return f.enabled ? "applied" : "clear";
}

export type BannerCheck = "ok" | "en_required" | "too_long";

export function checkBanner(en: string, hi: string): BannerCheck {
  if (en.trim() === "") return "en_required";
  if (en.trim().length > BANNER_MAX || hi.trim().length > BANNER_MAX) return "too_long";
  return "ok";
}

/** Turns the server's machine code into a message key under adminFlags.errors. Raw server text is never shown. */
export function mapFlagsError(
  error: unknown,
): "network" | "forbidden" | "conflict" | "invalid" | "notFound" | "unknown" {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "version_conflict":
      return "conflict";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
