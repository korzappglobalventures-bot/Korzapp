// The site notice (migration 0119, api.get_site_notice): a short plain-text line staff can show on every shop page.
// Pure helpers; the page never trusts markup: the text is rendered as text only.

export type SiteNotice = { en: string; hi: string | null };

/** The notice, or null when none is active or the answer is malformed (a broken read shows nothing, never an error). */
export function parseNotice(data: unknown): SiteNotice | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { active?: unknown; text?: unknown };
  if (d.active !== true || typeof d.text !== "object" || d.text === null) return null;
  const t = d.text as { en?: unknown; hi?: unknown };
  if (typeof t.en !== "string" || t.en.trim() === "") return null;
  return { en: t.en, hi: typeof t.hi === "string" && t.hi.trim() !== "" ? t.hi : null };
}

/** Hindi readers see the Hindi text when staff wrote it, else the English text. */
export function noticeText(n: SiteNotice, locale: "en" | "hi"): string {
  return locale === "hi" && n.hi ? n.hi : n.en;
}
