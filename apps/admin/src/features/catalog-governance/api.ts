import { supabase } from "../../lib/supabase";
import {
  bannedKeywordsSchema,
  licenceKindsSchema,
  attributesSchema,
  categoriesSchema,
  categoryDetailSchema,
  hsnProposalsSchema,
  hsnRatesSchema,
  type AttributesData,
  type BannedKeyword,
  type LicenceKinds,
  type CategoriesData,
  type CategoryDetail,
  type HsnCursor,
  type HsnProposal,
  type HsnRatesPage,
  type AttributeType,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "category_has_live_products", ...). */
export class GovernanceApiError extends Error {}

const fail = (error: { message: string }) => new GovernanceApiError(error.message);
const rpc = async (name: string, args?: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw fail(error);
  return data;
};

export const fetchCategories = async (): Promise<CategoriesData> =>
  categoriesSchema.parse(await rpc("admin_categories_list"));

export const fetchCategoryDetail = async (categoryId: string): Promise<CategoryDetail> =>
  categoryDetailSchema.parse(await rpc("admin_category_detail", { p_category_id: categoryId }));

export type CategoryCreate = {
  parentId: string | null;
  slug: string;
  name: string;
  wave: number;
  restricted: boolean;
  requiredLicences: string[];
};
export const createCategory = (c: CategoryCreate) =>
  rpc("admin_category_create", {
    p_parent_id: c.parentId,
    p_slug: c.slug,
    p_name: c.name,
    p_wave: c.wave,
    p_restricted: c.restricted,
    p_required_licences: c.requiredLicences,
  });

export const updateCategory = (a: {
  categoryId: string;
  patch: Record<string, unknown>;
  reason: string | null;
}) =>
  rpc("admin_category_update", {
    p_category_id: a.categoryId,
    p_patch: a.patch,
    p_reason: a.reason,
  });

export const setCategoryNameHi = (a: { categoryId: string; nameHi: string }) =>
  rpc("admin_category_set_name_hi", {
    p_category_id: a.categoryId,
    p_name_hi: a.nameHi.trim() || null,
    p_reason: null,
  });

export const fetchAttributes = async (categoryId: string): Promise<AttributesData> =>
  attributesSchema.parse(await rpc("admin_category_attributes", { p_category_id: categoryId }));

export type AttributeSave = {
  categoryId: string;
  attributeId: string | null;
  code: string;
  label: string;
  type: AttributeType;
  enumValues: string[] | null;
  required: boolean;
  filterable: boolean;
  /** An empty text clears the Hindi label; an empty list clears the Hindi choices (migration 0282). */
  labelHi: string;
  enumValuesHi: string[];
};
export const saveAttribute = (a: AttributeSave) =>
  rpc("admin_attribute_save", {
    p_category_id: a.categoryId,
    p_attribute_id: a.attributeId,
    p_code: a.code,
    p_label: a.label,
    p_type: a.type,
    p_enum_values: a.enumValues,
    p_required: a.required,
    p_filterable: a.filterable,
    p_label_hi: a.labelHi,
    p_enum_values_hi: a.enumValuesHi,
  });

export const deleteAttribute = (a: { attributeId: string; reason: string }) =>
  rpc("admin_attribute_delete", { p_attribute_id: a.attributeId, p_reason: a.reason });

export const fetchHsnRates = async (
  q: string | null,
  status: string | null,
  after: HsnCursor | null,
): Promise<HsnRatesPage> =>
  hsnRatesSchema.parse(
    await rpc("admin_hsn_rates", { p_q: q, p_status: status, p_limit: 25, p_after: after }),
  );

export const fetchHsnProposals = async (status: string | null): Promise<HsnProposal[]> =>
  hsnProposalsSchema.parse(await rpc("admin_hsn_proposals", { p_status: status })).items;

export const proposeHsn = (a: {
  code: string;
  rateBps: number;
  cessBps: number;
  validFrom: string;
  sourceRef: string;
}) =>
  rpc("admin_hsn_propose", {
    p_hsn_code: a.code,
    p_rate_bps: a.rateBps,
    p_cess_bps: a.cessBps,
    p_valid_from: a.validFrom,
    p_source_ref: a.sourceRef,
  });

export const decideHsn = (a: {
  id: number;
  decision: "approve" | "reject";
  reason: string | null;
}) => rpc("admin_hsn_decide", { p_proposal_id: a.id, p_decision: a.decision, p_reason: a.reason });

export const withdrawHsn = (id: number) => rpc("admin_hsn_withdraw", { p_proposal_id: id });

export const fetchBannedKeywords = async (): Promise<BannedKeyword[]> =>
  bannedKeywordsSchema.parse(await rpc("admin_banned_keywords_list")).items;

export const addBannedKeyword = (a: { word: string; note: string }) =>
  rpc("admin_banned_keyword_add", { p_word: a.word, p_note: a.note.trim() || null });

export const removeBannedKeyword = (a: { id: string; reason: string }) =>
  rpc("admin_banned_keyword_remove", { p_id: a.id, p_reason: a.reason.trim() });

export const fetchLicenceKinds = async (): Promise<LicenceKinds> =>
  licenceKindsSchema.parse(await rpc("admin_licence_kinds"));

export const saveLicenceKind = (a: { code: string; name: string; note: string }) =>
  rpc("admin_licence_kind_save", {
    p_code: a.code.trim(),
    p_name: a.name.trim(),
    p_note: a.note.trim() || null,
  });

export const deleteLicenceKind = (a: { code: string; reason: string }) =>
  rpc("admin_licence_kind_delete", { p_code: a.code, p_reason: a.reason.trim() });
