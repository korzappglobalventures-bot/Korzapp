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

type ReviewFields = Pick<ReviewInput, "rating" | "title" | "body" | "language">;

/** The rating, title, body and language fields shared by writing and editing a review. Null when anything is wrong. */
function parseReviewFields(form: FormData): ReviewFields | null {
  const ratingRaw = form.get("rating");
  const title = form.get("title");
  const body = form.get("body");
  const language = form.get("language");
  const rating = typeof ratingRaw === "string" && /^[1-5]$/.test(ratingRaw) ? Number(ratingRaw) : 0;
  if (rating === 0) return null;
  if (typeof language !== "string" || !(REVIEW_LANGUAGES as readonly string[]).includes(language))
    return null;
  const t = typeof title === "string" ? title.trim() : "";
  const b = typeof body === "string" ? body.trim() : "";
  if (t.length > LIMITS.title || b.length > LIMITS.reviewBody) return null;
  return { rating, title: t || null, body: b || null, language: language as ReviewLanguage };
}

/** Validates the write-a-review form. Returns null when anything is wrong (the action answers `invalid_input`). */
export function parseReviewForm(form: FormData): ReviewInput | null {
  const orderItemId = form.get("orderItemId");
  if (!isUuid(orderItemId)) return null;
  const fields = parseReviewFields(form);
  return fields ? { orderItemId, ...fields } : null;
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

/** The fixed list of report reasons (migration 0105). The wording is a draft `[TBD wording]` in en and hi. */
export const REPORT_REASONS = [
  "fake_or_paid",
  "offensive",
  "off_topic",
  "personal_info",
  "spam_or_ad",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_NOTE_MAX = 300;

export type EditInput = {
  reviewId: string;
  version: number;
  rating: number;
  title: string | null;
  body: string | null;
  language: ReviewLanguage;
};

/** Validates the edit-your-review form. Null when anything is wrong (the action answers `invalid_input`). */
export function parseEditForm(form: FormData): EditInput | null {
  const reviewId = form.get("reviewId");
  const versionRaw = form.get("version");
  if (!isUuid(reviewId)) return null;
  const version =
    typeof versionRaw === "string" && /^[0-9]{1,9}$/.test(versionRaw) ? Number(versionRaw) : -1;
  if (version < 0) return null;
  const fields = parseReviewFields(form);
  return fields ? { reviewId, version, ...fields } : null;
}

/** Validates the delete form: the review id and its version. */
export function parseDeleteForm(form: FormData): { reviewId: string; version: number } | null {
  const reviewId = form.get("reviewId");
  const versionRaw = form.get("version");
  if (!isUuid(reviewId)) return null;
  if (typeof versionRaw !== "string" || !/^[0-9]{1,9}$/.test(versionRaw)) return null;
  return { reviewId, version: Number(versionRaw) };
}

/** Validates the report form. The note is optional, trimmed, at most 300 characters. */
export function parseReportForm(
  form: FormData,
): { reviewId: string; reason: ReportReason; note: string | null } | null {
  const reviewId = form.get("reviewId");
  const reason = form.get("reason");
  const note = form.get("note");
  if (!isUuid(reviewId)) return null;
  if (typeof reason !== "string" || !(REPORT_REASONS as readonly string[]).includes(reason))
    return null;
  const n = typeof note === "string" ? note.trim() : "";
  if (n.length > REPORT_NOTE_MAX) return null;
  return { reviewId, reason: reason as ReportReason, note: n || null };
}
