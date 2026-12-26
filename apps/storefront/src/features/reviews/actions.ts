"use server";

// Review and Q&A Server Actions. Inputs are validated BEFORE any RPC; raw database text is never returned, only a stable
// code that the component maps to a translated message. Every write is an api.* RPC with the signed-in cookie client.
import { RpcError, callRpc, isAuthError } from "../../lib/rpc";
import { getMyHelpfulVotes, getQuestions, getReviews } from "./api";
import {
  LIMITS,
  cleanText,
  isUuid,
  parseDeleteForm,
  parseEditForm,
  parseReportForm,
  parseReviewForm,
} from "./core";
import type { Cursor, MoreQuestionsResult, MoreReviewsResult, WriteState } from "./types";

const seq = () => Date.now();

function failure(e: unknown): WriteState {
  if (isAuthError(e)) return { status: "signed_out", seq: seq() };
  return { status: "error", code: e instanceof RpcError ? e.code : "network", seq: seq() };
}

/** Write a review of one delivered order item. Starts pending: a moderator publishes it. */
export async function submitReview(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const input = parseReviewForm(formData);
  if (!input) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    await callRpc("submit_review", {
      p_order_item_id: input.orderItemId,
      p_rating: input.rating,
      p_title: input.title,
      p_body: input.body,
      p_language: input.language,
      p_media_ids: [], // review photos wait for an upload path (C-78)
    });
    return { status: "ok", seq: seq() };
  } catch (e) {
    return failure(e);
  }
}

/**
 * Change one of the customer's own reviews. A real change sends it back to pending (it is hidden until a moderator checks
 * it again); the same words and rating change nothing. A stale version is refused.
 */
export async function editReview(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const input = parseEditForm(formData);
  if (!input) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    const res = await callRpc("edit_my_review", {
      p_review_id: input.reviewId,
      p_version: input.version,
      p_rating: input.rating,
      p_title: input.title,
      p_body: input.body,
      p_language: input.language,
    });
    const changed = (res as { changed?: unknown } | null)?.changed !== false;
    return changed ? { status: "ok", seq: seq() } : { status: "ok", seq: seq(), info: "unchanged" };
  } catch (e) {
    return failure(e);
  }
}

/** Delete one of the customer's own reviews (soft: its words are cleared, it stops counting). */
export async function deleteReview(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const input = parseDeleteForm(formData);
  if (!input) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    await callRpc("delete_my_review", { p_review_id: input.reviewId, p_version: input.version });
    return { status: "ok", seq: seq() };
  } catch (e) {
    return failure(e);
  }
}

export type HelpfulResult =
  | { status: "ok"; helpful: boolean; count: number }
  | { status: "signed_out" }
  | { status: "error"; code: string };

/** Mark a published review helpful, or take the mark back. Never changes the rating; one mark per person, not on your own review. */
export async function setReviewHelpful(reviewId: string, helpful: boolean): Promise<HelpfulResult> {
  if (!isUuid(reviewId) || typeof helpful !== "boolean")
    return { status: "error", code: "invalid_input" };
  try {
    const res = await callRpc("set_review_helpful", { p_review_id: reviewId, p_helpful: helpful });
    const o = (res ?? {}) as { helpful_count?: unknown };
    const count = typeof o.helpful_count === "number" && o.helpful_count >= 0 ? o.helpful_count : 0;
    return { status: "ok", helpful, count };
  } catch (e) {
    if (isAuthError(e)) return { status: "signed_out" };
    return { status: "error", code: e instanceof RpcError ? e.code : "network" };
  }
}

/** Report a published review. It never hides the review by itself; staff decide. */
export async function reportReview(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const input = parseReportForm(formData);
  if (!input) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    const res = await callRpc("report_review", {
      p_review_id: input.reviewId,
      p_reason: input.reason,
      p_note: input.note,
    });
    const already = (res as { already_reported?: unknown } | null)?.already_reported === true;
    return already ? { status: "ok", seq: seq(), info: "already" } : { status: "ok", seq: seq() };
  } catch (e) {
    return failure(e);
  }
}

/** Ask a question about a product. Starts pending. */
export async function askQuestion(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const productId = formData.get("productId");
  const body = cleanText(formData.get("body"), LIMITS.questionMin, LIMITS.questionMax);
  if (!isUuid(productId) || !body) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    await callRpc("submit_question", { p_product_id: productId, p_body: body });
    return { status: "ok", seq: seq() };
  } catch (e) {
    return failure(e);
  }
}

/** Answer a published question as a customer (community answer). Starts pending. Sellers answer from the seller app. */
export async function answerQuestion(_prev: WriteState, formData: FormData): Promise<WriteState> {
  const questionId = formData.get("questionId");
  const body = cleanText(formData.get("body"), LIMITS.answerMin, LIMITS.answerMax);
  if (!isUuid(questionId) || !body) return { status: "error", code: "invalid_input", seq: seq() };
  try {
    await callRpc("answer_question", {
      p_question_id: questionId,
      p_body: body,
      p_answerer_type: "customer",
    });
    return { status: "ok", seq: seq() };
  } catch (e) {
    return failure(e);
  }
}

function validCursor(c: Cursor): boolean {
  return (
    !!c &&
    typeof c.beforeAt === "string" &&
    !Number.isNaN(Date.parse(c.beforeAt)) &&
    isUuid(c.beforeId)
  );
}

/** "Show more reviews": the next page after the cursor the previous page returned. */
export async function loadMoreReviews(
  productId: string,
  cursor: Cursor,
): Promise<MoreReviewsResult> {
  if (!isUuid(productId) || !validCursor(cursor)) return { status: "error" };
  try {
    const page = await getReviews(productId, cursor);
    const voted = await getMyHelpfulVotes(page.items.map((r) => r.id));
    return { status: "ok", items: page.items, next: page.next, voted };
  } catch {
    return { status: "error" };
  }
}

export async function loadMoreQuestions(
  productId: string,
  cursor: Cursor,
): Promise<MoreQuestionsResult> {
  if (!isUuid(productId) || !validCursor(cursor)) return { status: "error" };
  try {
    const page = await getQuestions(productId, cursor);
    return { status: "ok", items: page.items, next: page.next };
  } catch {
    return { status: "error" };
  }
}
