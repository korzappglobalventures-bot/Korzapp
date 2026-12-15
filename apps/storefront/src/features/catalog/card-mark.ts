// The Verified Maker mark on product cards (migration 0123, api.maker_marks). Pure, so it can be unit-tested; no server-only import.

/** Parse the api.maker_marks answer into a set of seller slugs. Anything that is not a string is dropped, never guessed. */
export function parseCardMarks(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const slug of raw) if (typeof slug === "string" && slug.length > 0) out.add(slug);
  return out;
}

/** The label for one card, or undefined: the mark shows ONLY for a seller the database reported as currently verified. */
export function markLabelFor(
  marks: ReadonlySet<string> | undefined,
  sellerSlug: string,
  label: string,
): string | undefined {
  return marks?.has(sellerSlug) ? label : undefined;
}
