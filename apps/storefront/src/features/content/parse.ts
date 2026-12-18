// Published pages and FAQs (migration 0207). Pure helpers; the text is plain text and is only ever rendered as text, never as markup.

export type PublishedPage = { title: string; body: string; version: number; publishedAt: string };
export type PublicFaq = { id: string; question: string; answer: string };

/** The published page, or null when nothing is published or the answer is malformed (a broken read shows the placeholder, never an error). */
export function parsePage(data: unknown): PublishedPage | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as { title?: unknown; body?: unknown; version?: unknown; published_at?: unknown };
  if (
    typeof d.title !== "string" ||
    d.title.trim() === "" ||
    typeof d.body !== "string" ||
    d.body.trim() === ""
  )
    return null;
  return {
    title: d.title,
    body: d.body,
    version: typeof d.version === "number" ? d.version : 0,
    publishedAt: typeof d.published_at === "string" ? d.published_at : "",
  };
}

/** Paragraphs are separated by a blank line; single line breaks stay inside a paragraph. */
export function splitParagraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

export function parseFaqs(data: unknown): PublicFaq[] {
  if (!Array.isArray(data)) return [];
  const out: PublicFaq[] = [];
  for (const row of data) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as { id?: unknown; question?: unknown; answer?: unknown };
    if (
      typeof r.id === "string" &&
      typeof r.question === "string" &&
      r.question.trim() !== "" &&
      typeof r.answer === "string" &&
      r.answer.trim() !== ""
    )
      out.push({ id: r.id, question: r.question, answer: r.answer });
  }
  return out;
}
