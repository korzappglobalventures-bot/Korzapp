import { z } from "zod";

export const PAGE_KEYS = [
  "terms",
  "privacy",
  "returns",
  "shipping",
  "seller_agreement",
  "grievance",
] as const;
export type PageKey = (typeof PAGE_KEYS)[number];
export const LOCALES = ["en", "hi"] as const;
export type PageLocale = (typeof LOCALES)[number];

/** api.page_* and api.faq_* (migration 0207). Plain text only. */
export const pageSummarySchema = z.object({
  page_key: z.string(),
  locale: z.string(),
  published: z
    .object({
      version: z.number(),
      title: z.string(),
      published_at: z.string(),
      published_by: z.string().nullable(),
    })
    .nullable(),
  draft: z
    .object({
      version: z.number(),
      rev: z.number(),
      title: z.string(),
      updated_at: z.string(),
      edited_by: z.string().nullable(),
      mine: z.boolean(),
    })
    .nullable(),
});
export type PageSummary = z.infer<typeof pageSummarySchema>;
export const pageListSchema = z.array(pageSummarySchema);

export const pageDetailSchema = z.object({
  page_key: z.string(),
  locale: z.string(),
  published: z
    .object({ version: z.number(), title: z.string(), body: z.string(), published_at: z.string() })
    .nullable(),
  draft: z
    .object({
      version: z.number(),
      rev: z.number(),
      title: z.string(),
      body: z.string(),
      updated_at: z.string(),
      edited_by: z.string().nullable(),
      mine: z.boolean(),
    })
    .nullable(),
  history: z.array(
    z.object({
      version: z.number(),
      status: z.string(),
      title: z.string(),
      published_at: z.string().nullable(),
      published_by: z.string().nullable(),
    }),
  ),
});
export type PageDetail = z.infer<typeof pageDetailSchema>;

export const faqSchema = z.object({
  id: z.string(),
  position: z.number(),
  status: z.string(),
  question_en: z.string(),
  answer_en: z.string(),
  question_hi: z.string().nullable(),
  answer_hi: z.string().nullable(),
  version: z.number(),
  updated_at: z.string(),
  updated_by: z.string().nullable(),
});
export type Faq = z.infer<typeof faqSchema>;
export const faqListSchema = z.array(faqSchema);
