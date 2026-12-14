// Pure helpers for the reviews feature: input checks that run BEFORE any RPC, and display helpers. No server-only import,
// so they can be unit-tested (core.test.ts).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export const REVIEW_LANGUAGES = ["hi", "en", "hinglish"] as const;
export type ReviewLanguage = (typeof REVIEW_LANGUAGES)[number];

export const LIMITS = {
  title: 120,
  reviewBody: 4000,
  questionMin: 5,
  questionMax: 1000,
  answerMin: 2,
  answerMax: 2000,
} as const;

/** The language a review is written in defaults to the page language. */
export function defaultReviewLanguage(locale: string): ReviewLanguage {
  return locale === "hi" ? "hi" : "en";
}

export type ReviewInput = {
  orderItemId: string;
  rating: number;
  title: string | null;
  body: string | null;
  language: ReviewLanguage;
};

/** Validates the write-a-review form. Returns null when anything is wrong (the action answers `invalid_input`). */
export function parseReviewForm(form: FormData): ReviewInput | null {
  const orderItemId = form.get("orderItemId");
  const ratingRaw = form.get("rating");
  const title = form.get("title");
  const body = form.get("body");
  const language = form.get("language");
  if (!isUuid(orderItemId)) return null;
  const rating = typeof ratingRaw === "string" && /^[1-5]$/.test(ratingRaw) ? Number(ratingRaw) : 0;
  if (rating === 0) return null;
  if (typeof language !== "string" || !(REVIEW_LANGUAGES as readonly string[]).includes(language))
    return null;
  const t = typeof title === "string" ? title.trim() : "";
  const b = typeof body === "string" ? body.trim() : "";
  if (t.length > LIMITS.title || b.length > LIMITS.reviewBody) return null;
  return {
    orderItemId,
    rating,
    title: t || null,
    body: b || null,
    language: language as ReviewLanguage,
  };
}

/** A question or answer text within the database's length checks, or null. */
export function cleanText(raw: unknown, min: number, max: number): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  return t.length >= min && t.length <= max ? t : null;
}

/** Fixed zone so a date renders the same on the server and in the browser (no hydration mismatch). */
export function formatDate(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

/** One decimal, as shown next to the stars ("4.3"). */
export function formatAverage(average: number): string {
  return average.toFixed(1);
}

/** Share of the largest bucket, 0..100, for the histogram bar width. */
export function barPercent(count: number, histogram: readonly number[]): number {
  const max = Math.max(0, ...histogram);
  return max === 0 ? 0 : Math.round((count / max) * 100);
}
