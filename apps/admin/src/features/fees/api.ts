import { supabase } from "../../lib/supabase";
import {
  categoriesSchema,
  previewSchema,
  productsSchema,
  proposalsSchema,
  quoteSchema,
  ratesSchema,
  type FeeCategory,
  type FeeProduct,
  type Preview,
  type Proposal,
  type Quote,
  type RateCursor,
  type RatesPage,
  type Scope,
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
