import { describe, expect, it } from "vitest";
import {
  barPercent,
  cleanText,
  defaultReviewLanguage,
  formatAverage,
  formatDate,
  parseReviewForm,
} from "./core";

const ITEM = "b7600000-0000-7000-8000-000000000001";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("parseReviewForm", () => {
  const ok = { orderItemId: ITEM, rating: "4", title: "  Nice  ", body: "Good", language: "en" };
  it("accepts a valid form and trims", () => {
    expect(parseReviewForm(form(ok))).toEqual({
      orderItemId: ITEM,
      rating: 4,
      title: "Nice",
      body: "Good",
      language: "en",
    });
  });
  it("allows a rating alone", () => {
    expect(parseReviewForm(form({ ...ok, title: "", body: "" }))).toMatchObject({
      title: null,
      body: null,
    });
  });
  it.each(["0", "6", "", "x", "4.5"])("rejects rating %j", (rating) => {
    expect(parseReviewForm(form({ ...ok, rating }))).toBeNull();
  });
  it("rejects a bad item id and a bad language", () => {
    expect(parseReviewForm(form({ ...ok, orderItemId: "nope" }))).toBeNull();
    expect(parseReviewForm(form({ ...ok, language: "fr" }))).toBeNull();
  });
  it("enforces the length limits", () => {
    expect(parseReviewForm(form({ ...ok, title: "x".repeat(121) }))).toBeNull();
    expect(parseReviewForm(form({ ...ok, title: "x".repeat(120) }))).not.toBeNull();
    expect(parseReviewForm(form({ ...ok, body: "x".repeat(4001) }))).toBeNull();
  });
});

describe("cleanText", () => {
  it("trims and bounds", () => {
    expect(cleanText("  hello  ", 5, 10)).toBe("hello");
    expect(cleanText("hi", 5, 10)).toBeNull();
    expect(cleanText("x".repeat(11), 5, 10)).toBeNull();
    expect(cleanText(null, 5, 10)).toBeNull();
  });
});

describe("display helpers", () => {
  it("picks the review language from the page language", () => {
    expect(defaultReviewLanguage("hi")).toBe("hi");
    expect(defaultReviewLanguage("en")).toBe("en");
  });
  it("formats the average with one decimal", () => {
    expect(formatAverage(4.333)).toBe("4.3");
    expect(formatAverage(5)).toBe("5.0");
  });
  it("sizes histogram bars against the largest bucket", () => {
    expect(barPercent(5, [1, 0, 0, 2, 5])).toBe(100);
    expect(barPercent(1, [1, 0, 0, 2, 4])).toBe(25);
    expect(barPercent(0, [0, 0, 0, 0, 0])).toBe(0);
  });
  it("formats a date in India time, and an invalid one as empty", () => {
    expect(formatDate("2026-12-12T20:00:00Z", "en")).toContain("2026");
    expect(formatDate("not a date", "en")).toBe("");
  });
});
