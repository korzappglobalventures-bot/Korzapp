import { supabase } from "../../lib/supabase";
import {
  faqListSchema,
  faqSchema,
  pageDetailSchema,
  pageListSchema,
  type Faq,
  type PageDetail,
  type PageSummary,
} from "./schema";

/** PostgREST errors carry the machine code in `message` (e.g. "maker_checker"). */
export class ContentApiError extends Error {}

async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new ContentApiError(error.message);
  return data;
}

export const fetchPages = async (): Promise<PageSummary[]> =>
  pageListSchema.parse(await call("page_list"));
export const fetchPage = async (key: string, locale: string): Promise<PageDetail> =>
  pageDetailSchema.parse(await call("page_get", { p_key: key, p_locale: locale }));

export const saveDraft = (a: {
  key: string;
  locale: string;
  title: string;
  body: string;
  rev: number | null;
}) =>
  call("page_save_draft", {
    p_key: a.key,
    p_locale: a.locale,
    p_title: a.title,
    p_body: a.body,
    p_expected_rev: a.rev,
  });
export const discardDraft = (a: { key: string; locale: string; rev: number }) =>
  call("page_discard_draft", { p_key: a.key, p_locale: a.locale, p_expected_rev: a.rev });
export const publishDraft = (a: { key: string; locale: string; version: number }) =>
  call("page_publish", { p_key: a.key, p_locale: a.locale, p_draft_version: a.version });

export const fetchFaqs = async (): Promise<Faq[]> => faqListSchema.parse(await call("faq_list"));
export const saveFaq = async (a: {
  id: string | null;
  version: number | null;
  patch: Record<string, unknown>;
}): Promise<Faq> =>
  faqSchema.parse(
    await call("faq_save", { p_id: a.id, p_expected_version: a.version, p_patch: a.patch }),
  );
export const setFaqStatus = async (a: {
  id: string;
  status: "draft" | "published";
  version: number;
}): Promise<Faq> =>
  faqSchema.parse(
    await call("faq_set_status", { p_id: a.id, p_status: a.status, p_expected_version: a.version }),
  );
export const deleteFaq = (id: string) => call("faq_delete", { p_id: id });
export const reorderFaqs = (ids: string[]) => call("faq_reorder", { p_ids: ids });
