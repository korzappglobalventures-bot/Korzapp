/** Keys under "adminReviews.errors". Raw server text is never shown. */
export type ReviewsErrorKey =
  "network" | "forbidden" | "invalid" | "notFound" | "notPending" | "ownContent" | "unknown";

export function mapReviewsError(error: unknown): ReviewsErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "invalid_state":
    case "not_pending":
    case "not_published":
      return "notPending";
    case "own_content":
      return "ownContent";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
