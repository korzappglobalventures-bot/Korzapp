const KNOWN = [
  "forbidden",
  "not_found",
  "invalid_input",
  "stale_version",
  "maker_checker",
  "too_many_faqs",
  "faq_incomplete",
];

/** Keys under "adminContent.errors". The raw server text is never shown. */
export function contentErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return KNOWN.includes(code) ? code : "unknown";
}
