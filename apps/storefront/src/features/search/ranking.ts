// What the public "How we rank" page may say: parsed from api.get_ranking_disclosure (0142), which lists only the signals
// whose weight is an APPROVED config value above 0. Pure parsing here (unit tested); the read is in ranking-api.ts.
export const RANK_SIGNALS = ["stock", "rating", "recency", "delivery"] as const;
export type RankSignalKey = (typeof RANK_SIGNALS)[number];

export type RankDisclosure = {
  signals: { key: RankSignalKey; weight: number }[];
  /** Reviews a product needs for the full rating boost; present only when the rating signal is on. */
  ratingMinReviews: number | null;
  /** Days over which the recency boost fades to nothing; present only when the recency signal is on. */
  recencyDays: number | null;
};

const isSignal = (v: unknown): v is RankSignalKey =>
  (RANK_SIGNALS as readonly unknown[]).includes(v);
const whole = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

/** Throws on a shape it does not know: the page then says it cannot show the details, never a guess. */
export function parseRankDisclosure(data: unknown): RankDisclosure {
  if (typeof data !== "object" || data === null)
    throw new Error("ranking disclosure is not an object");
  const o = data as Record<string, unknown>;
  if (!Array.isArray(o["signals"])) throw new Error("ranking disclosure has no signals list");
  const signals: RankDisclosure["signals"] = [];
  for (const raw of o["signals"]) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const weight = whole(s["weight"]);
    if (!isSignal(s["key"]) || weight === null)
      throw new Error("ranking disclosure has an unknown signal");
    if (weight > 0) signals.push({ key: s["key"], weight });
  }
  const ratingMinReviews = whole(o["rating_min_reviews"]);
  const recencyDays = whole(o["recency_days"]);
  if (signals.some((s) => s.key === "rating") && !ratingMinReviews)
    throw new Error("rating signal without its review count");
  if (signals.some((s) => s.key === "recency") && !recencyDays)
    throw new Error("recency signal without its days");
  return { signals, ratingMinReviews, recencyDays };
}
