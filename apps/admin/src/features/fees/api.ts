import { supabase } from "../../lib/supabase";
import {
  batchesSchema,
  batchItemsSchema,
  bulkPreviewSchema,
  categoriesSchema,
  previewSchema,
  productsSchema,
  proposalsSchema,
  quoteSchema,
  ratesSchema,
  sellerRequestsSchema,
  type Batch,
  type BulkKind,
  type BulkPreview,
  type FeeCategory,
  type FeeProduct,
  type Preview,
  type Proposal,
  type Quote,
  type RateCursor,
  type RatesPage,
  type Scope,
  type SellerRequest,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "maker_checker", ...). */
export class FeesApiError extends Error {}

const rpc = async (name: string, args?: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new FeesApiError(error.message);
  return data;
};

/** UX only: the server checks every call. */
export async function holdsPermission(key: string): Promise<boolean> {
  const { data, error } = await supabase.schema("api").rpc("holds_permission", { p_key: key });
  return !error && data === true;
}

export const fetchRates = async (
  status: string,
  scope: string | null,
  after: RateCursor | null,
): Promise<RatesPage> =>
  ratesSchema.parse(
    await rpc("fees_list_rates", {
      p_status: status,
      p_scope: scope,
      p_limit: 25,
      p_after: after,
    }),
  );

export const fetchProposals = async (status: string): Promise<Proposal[]> =>
  proposalsSchema.parse(await rpc("fees_proposals", { p_status: status, p_limit: 50 })).items;

export const fetchFeeCategories = async (): Promise<FeeCategory[]> =>
  categoriesSchema.parse(await rpc("fees_categories")).items;

export const findProducts = async (q: string): Promise<FeeProduct[]> =>
  productsSchema.parse(await rpc("fees_find_products", { p_q: q })).items;

export type Target = {
  scope: Scope;
  productId: string | null;
  categoryId: string | null;
  bandMin: number | null;
  bandMax: number | null;
  bps: number;
  validFrom: string | null;
};

const targetArgs = (a: Target) => ({
  p_scope: a.scope,
  p_product_id: a.productId,
  p_category_id: a.categoryId,
  p_band_min: a.bandMin,
  p_band_max: a.bandMax,
  p_bps: a.bps,
  p_valid_from: a.validFrom,
});

export const previewChange = async (a: Target): Promise<Preview> =>
  previewSchema.parse(await rpc("fees_preview_change", targetArgs(a)));

export const proposeChange = (a: Target & { reason: string }) =>
  rpc("fees_propose", { ...targetArgs(a), p_reason: a.reason });

export const decideProposal = (a: {
  id: number;
  decision: "approve" | "reject";
  reason: string | null;
}) => rpc("fees_decide", { p_proposal_id: a.id, p_decision: a.decision, p_reason: a.reason });

export const withdrawProposal = (id: number) => rpc("fees_withdraw", { p_proposal_id: id });

export const fetchQuote = async (a: {
  productId: string | null;
  categoryId: string | null;
  pricePaise: number;
  qty: number;
}): Promise<Quote> =>
  quoteSchema.parse(
    await rpc("commission_quote", {
      p_product_id: a.productId,
      p_category_id: a.productId ? null : a.categoryId,
      p_price_paise: a.pricePaise,
      p_qty: a.qty,
    }),
  );

export const fetchSellerRequests = async (status: string): Promise<SellerRequest[]> =>
  sellerRequestsSchema.parse(await rpc("fees_requests", { p_status: status, p_limit: 50 })).items;

export const decideRequest = (a: {
  id: number;
  decision: "approve" | "reject";
  reason: string | null;
}) =>
  rpc("fees_decide_request", { p_request_id: a.id, p_decision: a.decision, p_reason: a.reason });

export type BulkTarget = {
  kind: BulkKind;
  targetId: string;
  bps: number;
  validFrom: string | null;
};

const bulkArgs = (a: BulkTarget) => ({
  p_kind: a.kind,
  p_target_id: a.targetId,
  p_bps: a.bps,
  p_valid_from: a.validFrom,
});

export const previewBulk = async (a: BulkTarget): Promise<BulkPreview> =>
  bulkPreviewSchema.parse(await rpc("fees_bulk_preview", bulkArgs(a)));

export const proposeBulk = (a: BulkTarget & { reason: string }) =>
  rpc("fees_bulk_propose", { ...bulkArgs(a), p_reason: a.reason });

export const fetchBatches = async (status: string): Promise<Batch[]> =>
  batchesSchema.parse(await rpc("fees_batches", { p_status: status, p_limit: 50 })).items;

export const fetchBatchItems = async (batchId: string) =>
  batchItemsSchema.parse(await rpc("fees_batch_items", { p_batch_id: batchId }));

export const decideBulk = (a: {
  id: string;
  decision: "approve" | "reject";
  reason: string | null;
}) => rpc("fees_bulk_decide", { p_batch_id: a.id, p_decision: a.decision, p_reason: a.reason });

export const withdrawBulk = (id: string) => rpc("fees_bulk_withdraw", { p_batch_id: id });
