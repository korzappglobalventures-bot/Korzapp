import { z } from "zod";

/** api.admin_categories_list (migration 0128): one row per category, counts are for the category itself. */
export const categorySchema = z.object({
  id: z.string(),
  parent_id: z.string().nullable(),
  slug: z.string(),
  name: z.string(),
  /** Hindi name (0250); null when staff have not set one. */
  name_hi: z.string().nullish(),
  depth: z.number(),
  sort_order: z.number(),
  wave: z.number(),
  active: z.boolean(),
  restricted: z.boolean(),
  required_licences: z.array(z.string()),
  child_count: z.number(),
  attribute_count: z.number(),
  live_products: z.number(),
  live_sellers: z.number(),
});
export type Category = z.infer<typeof categorySchema>;

export const categoriesSchema = z.object({
  categories: z.array(categorySchema),
  licence_codes: z.array(z.string()),
  truncated: z.boolean(),
});
export type CategoriesData = z.infer<typeof categoriesSchema>;

const historySchema = z.object({
  at: z.string(),
  action: z.string(),
  actor_role: z.string().nullable(),
  by_you: z.boolean().nullable(),
  reason: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
});
export type HistoryRow = z.infer<typeof historySchema>;

export const categoryDetailSchema = z.object({
  category: categorySchema,
  usage: z.object({
    busy_products: z.number(),
    live_products: z.number(),
    live_sellers: z.number(),
  }),
  history: z.array(historySchema),
});
export type CategoryDetail = z.infer<typeof categoryDetailSchema>;

export const attributeTypes = ["text", "number", "enum", "bool"] as const;
export type AttributeType = (typeof attributeTypes)[number];

const attributeSchema = z.object({
  id: z.string(),
  code: z.string(),
  label: z.string(),
  /** Migrations 0277 and 0282: the Hindi label and the Hindi word of each choice (same order); null or missing when none. */
  label_hi: z.string().nullable().optional(),
  type: z.enum(attributeTypes),
  enum_values: z.array(z.string()).nullable(),
  enum_values_hi: z.array(z.string()).nullable().optional(),
  required: z.boolean(),
  filterable: z.boolean(),
});
export const ownAttributeSchema = attributeSchema.extend({ products_with_value: z.number() });
export const inheritedAttributeSchema = attributeSchema.extend({ from_category: z.string() });
export type OwnAttribute = z.infer<typeof ownAttributeSchema>;
export type InheritedAttribute = z.infer<typeof inheritedAttributeSchema>;

export const attributesSchema = z.object({
  own: z.array(ownAttributeSchema),
  inherited: z.array(inheritedAttributeSchema),
});
export type AttributesData = z.infer<typeof attributesSchema>;

/** api.admin_hsn_rates / admin_hsn_proposals (migration 0129): no staff id anywhere. */
export const hsnRateSchema = z.object({
  id: z.number(),
  hsn_code: z.string(),
  rate_bps: z.number(),
  cess_bps: z.number(),
  valid_from: z.string(),
  valid_to: z.string().nullable(),
  status: z.enum(["active", "scheduled", "expired"]),
  source_ref: z.string().nullable(),
  approved: z.boolean(),
});
export type HsnRate = z.infer<typeof hsnRateSchema>;

export const hsnCursorSchema = z.object({ code: z.string(), from: z.string(), id: z.number() });
export type HsnCursor = z.infer<typeof hsnCursorSchema>;

export const hsnRatesSchema = z.object({
  items: z.array(hsnRateSchema),
  next: hsnCursorSchema.nullable(),
});
export type HsnRatesPage = z.infer<typeof hsnRatesSchema>;

export const hsnProposalSchema = z.object({
  id: z.number(),
  hsn_code: z.string(),
  rate_bps: z.number(),
  cess_bps: z.number(),
  valid_from: z.string(),
  source_ref: z.string(),
  status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  created_at: z.string(),
  decided_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  mine: z.boolean(),
});
export type HsnProposal = z.infer<typeof hsnProposalSchema>;
export const hsnProposalsSchema = z.object({ items: z.array(hsnProposalSchema) });

/** api.admin_banned_keywords_list and admin_banned_keyword_add (migration 0252). */
export const bannedKeywordSchema = z.object({
  id: z.string(),
  word: z.string(),
  note: z.string().nullable(),
  created_at: z.string(),
  by_you: z.boolean(),
});
export const bannedKeywordsSchema = z.object({
  items: z.array(bannedKeywordSchema),
  limit: z.number(),
});
export type BannedKeyword = z.infer<typeof bannedKeywordSchema>;

/** api.admin_licence_kinds (migration 0254). */
export const licenceKindsSchema = z.object({
  fixed: z.array(z.string()),
  kinds: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      note: z.string().nullable(),
      created_at: z.string(),
      by_you: z.boolean(),
      categories: z.number(),
      shops: z.number(),
    }),
  ),
  limit: z.number(),
});
export type LicenceKinds = z.infer<typeof licenceKindsSchema>;
export type LicenceKind = LicenceKinds["kinds"][number];
