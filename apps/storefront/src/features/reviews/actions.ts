"use server";

// Review and Q&A Server Actions. Inputs are validated BEFORE any RPC; raw database text is never returned, only a stable
// code that the component maps to a translated message. Every write is an api.* RPC with the signed-in cookie client.
import { RpcError, callRpc, isAuthError } from "../../lib/rpc";
import { getQuestions, getReviews } from "./api";
import { LIMITS, cleanText, isUuid, parseReviewForm } from "./core";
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
    return { status: "ok", items: page.items, next: page.next };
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
