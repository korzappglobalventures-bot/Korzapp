import type { AgainstType } from "./grievance-form";

// Prefill for /grievance from the query string (the shop page "Report this shop" link). Pure and
// unit tested. Only a known category is accepted; the free text is cut to 500 characters and
// control characters are dropped. The text ends up as a textarea default, never as HTML.

const CATEGORIES: readonly string[] = ["seller", "platform", "delivery", "listing", "other"];
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseGrievancePrefill(sp: {
  category?: string | string[] | undefined;
  about?: string | string[] | undefined;
}): { category?: AgainstType; message?: string } {
  const category = first(sp.category);
  const about = first(sp.about)
    // eslint-disable-next-line no-control-regex
    ?.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .slice(0, 500)
    .trim();
  return {
    ...(category && CATEGORIES.includes(category) ? { category: category as AgainstType } : {}),
    ...(about ? { message: `${about}\n\n` } : {}),
  };
}
