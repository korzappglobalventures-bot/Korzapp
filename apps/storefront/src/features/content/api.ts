import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAnonClient } from "../../lib/supabase/anon";
import { parseFaqs, parsePage, type PublicFaq, type PublishedPage } from "./parse";
import { unstable_rethrow } from "next/navigation";

// Published pages and FAQs (migration 0207), the same for every visitor, so they are cached and shared ('minutes': a change by staff shows within about a
// minute). A read THROWS inside the cache (a failure must not be cached as "nothing published"); the exported functions turn any failure into the
// fallback: a page that is not available shows the placeholder, and a missing FAQ list shows no FAQ section. Neither ever breaks the page.

async function fetchPage(key: string, locale: string): Promise<PublishedPage | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`page:${key}:${locale}`);
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("get_static_page", { p_key: key, p_locale: locale });
  if (error) throw new Error(`get_static_page failed: ${error.message}`);
  return parsePage(data);
}

export async function getPublishedPage(
  key: "terms" | "privacy" | "shipping" | "returns" | "grievance",
  locale: "en" | "hi",
): Promise<PublishedPage | null> {
  try {
    return await fetchPage(key, locale);
  } catch (e) {
    // Next.js aborts a cached read when a prerender ends; that is not a failure to log or to show.
    unstable_rethrow(e);
    console.error("published page failed", e instanceof Error ? e.message : e);
    return null;
  }
}

async function fetchFaqs(locale: string): Promise<PublicFaq[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`faqs:${locale}`);
  const { data, error } = await createAnonClient()
    .schema("api")
    .rpc("list_faqs", { p_locale: locale });
  if (error) throw new Error(`list_faqs failed: ${error.message}`);
  return parseFaqs(data);
}

export async function getFaqs(locale: "en" | "hi"): Promise<PublicFaq[]> {
  try {
    return await fetchFaqs(locale);
  } catch (e) {
    // Next.js aborts a cached read when a prerender ends; that is not a failure to log or to show.
    unstable_rethrow(e);
    console.error("faqs failed", e instanceof Error ? e.message : e);
    return [];
  }
}
