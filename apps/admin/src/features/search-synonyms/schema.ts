import { z } from "zod";

/** api.admin_synonyms_list and friends (migration 0181). No staff id: only `by_me` on history rows. */
export const synonymSchema = z.object({
  id: z.number(),
  term: z.string(),
  equivalents: z.array(z.string()),
  locale: z.enum(["hi", "en"]),
  term_key: z.string(),
  equivalent_keys: z.array(z.string()),
  source: z.enum(["seed", "staff"]),
  reviewed: z.boolean(),
  version: z.number(),
  updated_at: z.string(),
});
export type Synonym = z.infer<typeof synonymSchema>;

export const cursorSchema = z.object({ t: z.string(), id: z.number() });
export type Cursor = z.infer<typeof cursorSchema>;

export const synonymPageSchema = z.object({
  items: z.array(synonymSchema),
  total: z.number(),
  next: cursorSchema.nullable(),
});
export type SynonymPage = z.infer<typeof synonymPageSchema>;

export const previewSchema = z.object({
  term: z.string(),
  equivalents: z.array(z.string()),
  words: z.array(z.object({ word: z.string(), key: z.string(), products: z.number() })),
  warnings: z.array(
    z.object({ code: z.string(), id: z.number().optional(), term: z.string().optional() }),
  ),
  live_products: z.number(),
});
export type Preview = z.infer<typeof previewSchema>;

const rowShape = z
  .object({
    term: z.string(),
    equivalents: z.array(z.string()),
    locale: z.string(),
    reviewed: z.boolean(),
  })
  .nullable();

export const historySchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      at: z.string(),
      action: z.string(),
      synonym_id: z.string(),
      reason: z.string().nullable(),
      before: rowShape.or(z.object({ reviewed: z.boolean() })).nullable(),
      after: rowShape.or(z.object({ reviewed: z.boolean() })).nullable(),
      by_me: z.boolean(),
      /** 0245: the server accepts a restore of this entry; `current_version` is the version to send (null for a delete entry). */
      restorable: z.boolean().optional(),
      current_version: z.number().nullable().optional(),
    }),
  ),
  next_after: z.number().nullable(),
});
export type History = z.infer<typeof historySchema>;

export const explainSchema = z.object({
  key: z.string(),
  expanded: z.string().nullable(),
  literal: z.string().nullable(),
  items: z.array(
    z.object({ product_id: z.string(), title: z.string(), category: z.string().nullable() }),
  ),
  has_more: z.boolean(),
});
export type Explain = z.infer<typeof explainSchema>;

export type ReviewFilter = "all" | "unreviewed" | "reviewed";
export type LocaleFilter = "hi" | "en" | "";
