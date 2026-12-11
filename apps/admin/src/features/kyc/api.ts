import { supabase } from "../../lib/supabase";
import { KYC_PAGE_SIZE, type KycStatus } from "./filters";
import { reviewSchema, type Review } from "./review-schema";
import { kycPageSchema, type KycCursor, type KycPage } from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "forbidden"). */
export class KycApiError extends Error {}

/** One keyset page (migration 0047). `after` is the cursor the previous page returned. */
export async function fetchKycQueue(status: KycStatus, after: KycCursor | null): Promise<KycPage> {
  const { data, error } = await supabase.schema("api").rpc("kyc_queue", {
    p_status: status,
    p_limit: KYC_PAGE_SIZE,
    p_after: after,
  });
  if (error) throw new KycApiError(error.message);
  return kycPageSchema.parse(data);
}

async function callReview(name: string, args: Record<string, unknown>): Promise<Review> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new KycApiError(error.message);
  return reviewSchema.parse(data);
}

export const fetchReview = (sellerId: string) =>
  callReview("kyc_application", { p_seller_id: sellerId });

export const reviewDocument = (args: {
  documentId: string;
  decision: "verified" | "rejected";
  reason: string | null;
  idempotencyKey: string;
}) =>
  callReview("review_kyc_document", {
    p_document_id: args.documentId,
    p_decision: args.decision,
    p_reason: args.reason,
    p_idempotency_key: args.idempotencyKey,
  });

export const reviewSeller = (args: {
  sellerId: string;
  decision: "approve" | "reject" | "request_info";
  reason: string | null;
  expectedVersion: number;
  idempotencyKey: string;
}) =>
  callReview("review_seller", {
    p_seller_id: args.sellerId,
    p_decision: args.decision,
    p_reason: args.reason,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });

/** Short-lived signed URL from the kyc-document-url Edge Function (the database decides who may view, and audits it). */
export async function fetchDocumentUrl(documentId: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke("kyc-document-url", {
    body: { document_id: documentId },
  });
  const url = (data as { url?: unknown } | null)?.url;
  if (error || typeof url !== "string") throw new KycApiError("view_failed");
  return url;
}
