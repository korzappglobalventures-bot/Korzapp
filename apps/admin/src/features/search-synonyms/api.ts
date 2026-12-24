import { supabase } from "../../lib/supabase";
import {
  explainSchema,
  historySchema,
  previewSchema,
  synonymPageSchema,
  synonymSchema,
  type Cursor,
  type Explain,
  type History,
  type LocaleFilter,
  type Preview,
  type ReviewFilter,
  type Synonym,
  type SynonymPage,
} from "./schema";

/** PostgREST errors carry the machine code in `message` ("forbidden", "duplicate_term", "version_conflict", ...). */
export class SynonymsApiError extends Error {
  /** For duplicate_term: the id of the row that already holds the word. */
  detail: string | null;
  constructor(message: string, detail?: string | null) {
    super(message);
    this.detail = detail ?? null;
  }
}

type Failure = { message: string; details?: string | null } | null;
const check = (error: Failure) => {
  if (error) throw new SynonymsApiError(error.message, error.details);
};
const rpc = (name: string, args: Record<string, unknown>) => supabase.schema("api").rpc(name, args);

export async function fetchSynonyms(a: {
  query: string;
  locale: LocaleFilter;
  review: ReviewFilter;
  after: Cursor | null;
}): Promise<SynonymPage> {
  const { data, error } = await rpc("admin_synonyms_list", {
    p_query: a.query.trim() || null,
    p_locale: a.locale || null,
    p_review: a.review,
    p_limit: 50,
    p_after: a.after,
  });
  check(error);
  return synonymPageSchema.parse(data);
}

export async function previewSynonym(a: {
  term: string;
  equivalents: string[];
  locale: "hi" | "en";
  id: number | null;
}): Promise<Preview> {
  const { data, error } = await rpc("admin_synonym_preview", {
    p_term: a.term,
    p_equivalents: a.equivalents,
    p_locale: a.locale,
    p_id: a.id,
  });
  check(error);
  return previewSchema.parse(data);
}

export async function saveSynonym(a: {
  id: number | null;
  expectedVersion: number | null;
  term: string;
  equivalents: string[];
  locale: "hi" | "en";
  reviewed: boolean;
  reason: string;
}): Promise<Synonym> {
  const { data, error } = await rpc("admin_synonym_save", {
    p_id: a.id,
    p_expected_version: a.expectedVersion,
    p_term: a.term,
    p_equivalents: a.equivalents,
    p_locale: a.locale,
    p_reviewed: a.reviewed,
    p_reason: a.reason.trim() || null,
  });
  check(error);
  return synonymSchema.parse(data);
}

export async function deleteSynonym(a: {
  id: number;
  expectedVersion: number;
  reason: string;
}): Promise<void> {
  const { error } = await rpc("admin_synonym_delete", {
    p_id: a.id,
    p_expected_version: a.expectedVersion,
    p_reason: a.reason,
  });
  check(error);
}

export async function restoreSynonym(a: {
  historyId: number;
  expectedVersion: number | null;
  reason: string;
}): Promise<Synonym> {
  const { data, error } = await rpc("admin_synonym_restore", {
    p_history_id: a.historyId,
    p_expected_version: a.expectedVersion,
    p_reason: a.reason,
  });
  check(error);
  return synonymSchema.parse(data);
}

export async function setReviewed(a: { id: number; reviewed: boolean }): Promise<Synonym> {
  const { data, error } = await rpc("admin_synonym_set_reviewed", {
    p_id: a.id,
    p_reviewed: a.reviewed,
  });
  check(error);
  return synonymSchema.parse(data);
}

export async function fetchHistory(after: number | null): Promise<History> {
  const { data, error } = await rpc("admin_synonym_history", {
    p_id: null,
    p_limit: 20,
    p_after: after,
  });
  check(error);
  return historySchema.parse(data);
}

export async function explainQuery(query: string): Promise<Explain> {
  const { data, error } = await rpc("admin_search_explain", { p_query: query });
  check(error);
  return explainSchema.parse(data);
}

/** Every word that matches the filter, page by page (the server caps a page at 50 here and the total at 5000). */
export async function fetchAllSynonyms(f: {
  query: string;
  locale: LocaleFilter;
  review: ReviewFilter;
}): Promise<Synonym[]> {
  const out: Synonym[] = [];
  let after: Cursor | null = null;
  for (let i = 0; i < 110; i++) {
    const page: SynonymPage = await fetchSynonyms({ ...f, after });
    out.push(...page.items);
    if (!page.next) break;
    after = page.next;
  }
  return out;
}
