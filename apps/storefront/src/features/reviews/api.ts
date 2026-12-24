import "server-only";
import {
  arr,
  bool,
  callRpc,
  isAuthError,
  num,
  optNum,
  optStr,
  rec,
  str,
  type Json,
} from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import type {
  AnswerItem,
  BlockedReason,
  Cursor,
  Eligibility,
  MyReview,
  MyReviewStatus,
  QuestionItem,
  QuestionsPage,
  ReviewItem,
  ReviewsPage,
  ReviewSummary,
} from "./types";

// Reads for the product page (api.list_product_reviews, list_product_questions, my_review_eligibility; migration 0077).
// Public data is read with the same cookie client as everything else: these functions are open to anon and signed-in
// callers alike. Never cached here: they sit behind <Suspense> and a moderator's decision shows within a request.

export const REVIEWS_PAGE_SIZE = 10;
export const QUESTIONS_PAGE_SIZE = 10;

function parseCursor(raw: unknown): Cursor | null {
  if (raw == null) return null;
  const c = rec(raw, "cursor");
  return { beforeAt: str(c["before_at"], "before_at"), beforeId: str(c["before_id"], "before_id") };
}

export function parseReviewItem(raw: unknown): ReviewItem {
  const r = rec(raw, "review");
  return {
    id: str(r["id"], "id"),
    rating: num(r["rating"], "rating"),
    title: optStr(r["title"], "title"),
    body: optStr(r["body"], "body"),
    language: str(r["language"], "language"),
    verifiedPurchase: bool(r["verified_purchase"], "verified_purchase"),
    reviewer: optStr(r["reviewer"], "reviewer"),
    createdAt: str(r["created_at"], "created_at"),
    sellerReply: optStr(r["seller_reply"], "seller_reply"),
    helpfulCount:
      typeof r["helpful_count"] === "number" && r["helpful_count"] > 0 ? r["helpful_count"] : 0,
  };
}

function parseSummary(raw: unknown): ReviewSummary {
  const s = rec(raw, "summary");
  const histogram = arr(s["histogram"], "histogram").map((n) => num(n, "histogram bucket"));
  if (histogram.length !== 5) throw new Error("unexpected histogram");
  return { count: num(s["count"], "count"), average: optNum(s["average"], "average"), histogram };
}

export function parseReviewsPage(raw: unknown): ReviewsPage {
  const o = rec(raw, "reviews page");
  return {
    summary: parseSummary(o["summary"]),
    items: arr(o["items"], "items").map(parseReviewItem),
    next: parseCursor(o["next"]),
  };
}

export async function getReviews(productId: string, cursor: Cursor | null): Promise<ReviewsPage> {
  return parseReviewsPage(
    await callRpc("list_product_reviews", {
      p_product_id: productId,
      p_limit: REVIEWS_PAGE_SIZE,
      p_before_at: cursor?.beforeAt ?? null,
      p_before_id: cursor?.beforeId ?? null,
      p_rating: null,
    }),
  );
}

function parseAnswer(raw: unknown): AnswerItem {
  const a = rec(raw, "answer");
  const type = str(a["answerer_type"], "answerer_type");
  return {
    id: str(a["id"], "id"),
    body: str(a["body"], "body"),
    answererType: type === "seller" || type === "staff" ? type : "customer",
    createdAt: str(a["created_at"], "created_at"),
  };
}

export function parseQuestionItem(raw: unknown): QuestionItem {
  const q: Json = rec(raw, "question");
  return {
    id: str(q["id"], "id"),
    body: str(q["body"], "body"),
    asker: optStr(q["asker"], "asker"),
    createdAt: str(q["created_at"], "created_at"),
    answers: arr(q["answers"], "answers").map(parseAnswer),
  };
}

export async function getQuestions(
  productId: string,
  cursor: Cursor | null,
): Promise<QuestionsPage> {
  const o = rec(
    await callRpc("list_product_questions", {
      p_product_id: productId,
      p_limit: QUESTIONS_PAGE_SIZE,
      p_before_at: cursor?.beforeAt ?? null,
      p_before_id: cursor?.beforeId ?? null,
    }),
    "questions page",
  );
  return { items: arr(o["items"], "items").map(parseQuestionItem), next: parseCursor(o["next"]) };
}

const BLOCKED: readonly string[] = [
  "not_purchased",
  "not_delivered",
  "already_reviewed",
  "window_closed",
];
const MY_STATUS: readonly string[] = ["pending", "published", "rejected", "removed"];

export function parseEligibility(raw: unknown): Eligibility {
  const o = rec(raw, "eligibility");
  if (bool(o["eligible"], "eligible")) {
    return { state: "eligible", orderItemId: str(o["order_item_id"], "order_item_id") };
  }
  const reason = str(o["reason"], "reason");
  if (!BLOCKED.includes(reason)) return { state: "unknown" };
  let review: { status: MyReviewStatus; rating: number } | null = null;
  if (o["review"] != null) {
    const r = rec(o["review"], "review");
    const status = str(r["status"], "status");
    if (MY_STATUS.includes(status)) {
      review = { status: status as MyReviewStatus, rating: num(r["rating"], "rating") };
    }
  }
  return { state: "blocked", reason: reason as BlockedReason, review };
}

/** Whether the visitor may write a review of this product, and if not, why. Signed-out visitors cause no RPC call. */
export async function getEligibility(productId: string): Promise<Eligibility> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) return { state: "signed_out" };
  try {
    return parseEligibility(await callRpc("my_review_eligibility", { p_product_id: productId }));
  } catch (e) {
    if (isAuthError(e)) return { state: "signed_out" };
    return { state: "unknown" };
  }
}

/** True when a user is signed in (no RPC). Used to decide between a form and a sign-in link. */
export async function isSignedIn(): Promise<boolean> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return !!data?.claims;
}

/** The caller's own reviews of this product (api.my_reviews, migration 0106). A failed read shows no panel, never a wrong one. */
export function parseMyReview(raw: unknown): MyReview {
  const r = rec(raw, "my review");
  const status = str(r["status"], "status");
  if (!MY_STATUS.includes(status)) throw new Error("unexpected review status");
  return {
    id: str(r["id"], "id"),
    orderItemId: str(r["order_item_id"], "order_item_id"),
    status: status as MyReviewStatus,
    rating: num(r["rating"], "rating"),
    title: optStr(r["title"], "title"),
    body: optStr(r["body"], "body"),
    language: str(r["language"], "language"),
    version: num(r["version"], "version"),
    sellerReply: optStr(r["seller_reply"], "seller_reply"),
    createdAt: str(r["created_at"], "created_at"),
    authorRemoved: bool(r["author_removed"], "author_removed"),
    editable: bool(r["editable"], "editable"),
  };
}

/** Which of these reviews the signed-in caller already marked helpful (api.my_helpful_votes, 0225). Any failure: none, so the button shows its default state. */
export async function getMyHelpfulVotes(reviewIds: readonly string[]): Promise<string[]> {
  if (reviewIds.length === 0 || reviewIds.length > 100) return [];
  try {
    return arr(await callRpc("my_helpful_votes", { p_review_ids: reviewIds }), "helpful votes").map(
      (x) => str(x, "review id"),
    );
  } catch {
    return [];
  }
}

export async function getMyReviews(productId: string): Promise<MyReview[]> {
  try {
    return arr(await callRpc("my_reviews", { p_product_id: productId }), "my reviews").map(
      parseMyReview,
    );
  } catch {
    return [];
  }
}
