/** Words typed one per line, or separated by commas, semicolons or "|". Blank entries are dropped; the server cleans and deduplicates again. */
export function parseEquivalents(text: string): string[] {
  return text
    .split(/[\n,;|]+/)
    .map((w) => w.replace(/\s+/g, " ").trim())
    .filter((w) => w !== "");
}

export const TERM_MAX = 60;
export const EQUIVALENTS_MAX = 20;
export const REASON_MAX = 500;

export type FormCheck =
  "ok" | "termEmpty" | "termLong" | "termWords" | "noEquivalents" | "tooMany" | "wordLong";

/** The same limits the server enforces, so an obvious mistake never needs a round trip. */
export function checkForm(term: string, equivalents: string[]): FormCheck {
  const t = term.replace(/\s+/g, " ").trim();
  if (t === "") return "termEmpty";
  if (t.length > TERM_MAX) return "termLong";
  if (t.split(" ").length > 3) return "termWords";
  if (equivalents.length === 0) return "noEquivalents";
  if (equivalents.length > EQUIVALENTS_MAX) return "tooMany";
  if (equivalents.some((w) => w.length > TERM_MAX)) return "wordLong";
  return "ok";
}

export type SynonymErrorKey =
  | "forbidden"
  | "duplicate"
  | "stale"
  | "notFound"
  | "invalid"
  | "unchanged"
  | "network"
  | "unknown";

export function mapSynonymError(error: unknown): SynonymErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "duplicate_term":
      return "duplicate";
    case "version_conflict":
      return "stale";
    case "not_found":
      return "notFound";
    case "invalid_input":
      return "invalid";
    case "invalid_state":
      return "unchanged";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
