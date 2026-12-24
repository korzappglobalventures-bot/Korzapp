import { supabase } from "../../lib/supabase";
import {
  duplicateGroupsSchema,
  flagsSchema,
  sellerLicencesSchema,
  foundProductsSchema,
  takedownStateSchema,
  queuePageSchema,
  reviewProductSchema,
  type DuplicateGroups,
  type FoundProduct,
  type SellerLicences,
  type QueueCursor,
  type QueuePage,
  type ReviewProduct,
  type TakedownState,
} from "./schema";

export class ModerationApiError extends Error {}
export const QUEUE_PAGE_SIZE = 25;

export async function fetchQueue(after: QueueCursor | null): Promise<QueuePage> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("moderation_queue", { p_limit: QUEUE_PAGE_SIZE, p_after: after });
  if (error) throw new ModerationApiError(error.message);
  return queuePageSchema.parse(data);
}

export async function fetchReviewProduct(productId: string): Promise<ReviewProduct> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("moderation_product", { p_product_id: productId });
  if (error) throw new ModerationApiError(error.message);
  return reviewProductSchema.parse(data);
}

export async function reviewProduct(args: {
  productId: string;
  decision: "approve" | "reject";
  reason: string | null;
  expectedVersion: number;
  idempotencyKey: string;
}): Promise<ReviewProduct> {
  const { data, error } = await supabase.schema("api").rpc("review_product", {
    p_product_id: args.productId,
    p_decision: args.decision,
    p_reason: args.reason,
    p_expected_version: args.expectedVersion,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new ModerationApiError(error.message);
  return reviewProductSchema.parse(data);
}

const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ModerationApiError(error.message);
  return data;
};

/** The banned words found in each product in review (only products that have a match are returned). */
export async function fetchFlags(productIds: string[]): Promise<Map<string, string[]>> {
  const data = flagsSchema.parse(await call("moderation_flags", { p_product_ids: productIds }));
  return new Map(data.flags.map((f) => [f.product_id, f.words]));
}

export const fetchTakedownState = async (productId: string): Promise<TakedownState> =>
  takedownStateSchema.parse(await call("moderation_takedown_state", { p_product_id: productId }));

export const findProducts = async (query: string): Promise<FoundProduct[]> =>
  foundProductsSchema.parse(
    await call("moderation_find_products", { p_query: query.trim(), p_status: null }),
  ).items;

export const takedownProduct = (a: {
  productId: string;
  reason: string;
  expectedVersion: number;
}) =>
  call("admin_product_takedown", {
    p_product_id: a.productId,
    p_reason: a.reason.trim(),
    p_expected_version: a.expectedVersion,
  });

export const liftTakedown = (a: { productId: string; reason: string; expectedVersion: number }) =>
  call("admin_product_lift_takedown", {
    p_product_id: a.productId,
    p_reason: a.reason.trim(),
    p_expected_version: a.expectedVersion,
  });

export const fetchDuplicateGroups = async (): Promise<DuplicateGroups> =>
  duplicateGroupsSchema.parse(await call("admin_duplicate_groups", {}));

export const markDuplicate = (a: {
  duplicateId: string;
  keptId: string;
  reason: string;
  expectedVersion: number;
}) =>
  call("admin_mark_duplicate", {
    p_duplicate_id: a.duplicateId,
    p_kept_id: a.keptId,
    p_reason: a.reason.trim(),
    p_expected_version: a.expectedVersion,
  });

export const fetchSellerLicences = async (sellerId: string): Promise<SellerLicences> =>
  sellerLicencesSchema.parse(await call("admin_seller_licences", { p_seller_id: sellerId }));

export const saveSellerLicence = (a: {
  sellerId: string;
  code: string;
  number: string;
  expiresOn: string;
  note: string;
}) =>
  call("admin_seller_licence_save", {
    p_seller_id: a.sellerId,
    p_code: a.code,
    p_number: a.number.trim(),
    p_expires_on: a.expiresOn || null,
    p_note: a.note.trim() || null,
  });

export const verifySellerLicence = (a: { sellerId: string; code: string }) =>
  call("admin_seller_licence_verify", { p_seller_id: a.sellerId, p_code: a.code });

export const removeSellerLicence = (a: { sellerId: string; code: string; reason: string }) =>
  call("admin_seller_licence_remove", {
    p_seller_id: a.sellerId,
    p_code: a.code,
    p_reason: a.reason.trim(),
  });
