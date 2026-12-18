import { describe, expect, it } from "vitest";
import { parseFaqs, parsePage, splitParagraphs } from "./parse";

describe("published page", () => {
  it("reads a page and rejects anything malformed or empty", () => {
    expect(
      parsePage({
        title: "Terms",
        body: "Hello",
        version: 3,
        published_at: "2026-12-16T00:00:00Z",
      }),
    ).toEqual({
      title: "Terms",
      body: "Hello",
      version: 3,
      publishedAt: "2026-12-16T00:00:00Z",
    });
    expect(parsePage(null)).toBeNull();
    expect(parsePage({ title: "T", body: "  " })).toBeNull();
    expect(parsePage({ title: 1, body: "B" })).toBeNull();
    expect(parsePage("<script>")).toBeNull();
  });

  it("splits paragraphs on blank lines and keeps single line breaks", () => {
    expect(splitParagraphs("One\nstill one\r\n\r\nTwo\n\n\n\nThree  ")).toEqual([
      "One\nstill one",
      "Two",
      "Three",
    ]);
    expect(splitParagraphs("  \n\n ")).toEqual([]);
  });
});

describe("FAQs", () => {
  it("keeps only complete rows", () => {
    expect(
      parseFaqs([
        { id: "a", question: "Q", answer: "A" },
        { id: "b", question: "", answer: "A" },
        { id: 3, question: "Q", answer: "A" },
        null,
      ]),
    ).toEqual([{ id: "a", question: "Q", answer: "A" }]);
    expect(parseFaqs({})).toEqual([]);
  });
});
