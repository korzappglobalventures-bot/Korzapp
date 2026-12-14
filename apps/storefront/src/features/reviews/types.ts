// Shapes of the review and Q&A RPCs (migration 0077, DBSCHEMA C-78), as the storefront uses them.

export type ReviewSummary = {
  count: number;
  /** Two decimals, null with no reviews. */
  average: number | null;
  /** Index 0 = one star ... index 4 = five stars. */
  histogram: number[];
};

export type ReviewItem = {
  id: string;
  rating: number;
  title: string | null;
  body: string | null;
  language: string;
  verifiedPurchase: boolean;
  /** First name only; null when the person has none (or erased their account). */
  reviewer: string | null;
  createdAt: string;
  sellerReply: string | null;
};

export type Cursor = { beforeAt: string; beforeId: string };

export type ReviewsPage = {
  summary: ReviewSummary;
  items: ReviewItem[];
  next: Cursor | null;
};

export type AnswerItem = {
  id: string;
  body: string;
  answererType: "seller" | "staff" | "customer";
  createdAt: string;
};

export type QuestionItem = {
  id: string;
  body: string;
  asker: string | null;
  createdAt: string;
  answers: AnswerItem[];
};

export type QuestionsPage = { items: QuestionItem[]; next: Cursor | null };

export type BlockedReason =
  "not_purchased" | "not_delivered" | "already_reviewed" | "window_closed";
export type MyReviewStatus = "pending" | "published" | "rejected" | "removed";

export type Eligibility =
  | { state: "signed_out" }
  | { state: "eligible"; orderItemId: string }
  | {
      state: "blocked";
      reason: BlockedReason;
      review: { status: MyReviewStatus; rating: number } | null;
    }
  /** The eligibility read failed: show nothing rather than a wrong reason. */
  | { state: "unknown" };

/** Result of a Server Action that writes something, for useActionState. */
export type WriteState =
  | { status: "idle" }
  | { status: "ok"; seq: number }
  | { status: "signed_out"; seq: number }
  | { status: "error"; code: string; seq: number };

export type MoreReviewsResult =
  { status: "ok"; items: ReviewItem[]; next: Cursor | null } | { status: "error" };
export type MoreQuestionsResult =
  { status: "ok"; items: QuestionItem[]; next: Cursor | null } | { status: "error" };
