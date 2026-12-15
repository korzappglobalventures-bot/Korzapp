import { describe, expect, it } from "vitest";
import { noticeText, parseNotice } from "./parse";

describe("site notice", () => {
  it("returns null when nothing is active or the answer is broken", () => {
    expect(parseNotice({ active: false, text: { en: null, hi: null } })).toBeNull();
    expect(parseNotice(null)).toBeNull();
    expect(parseNotice({ active: true, text: { en: "  " } })).toBeNull();
    expect(parseNotice("x")).toBeNull();
  });
  it("reads the text and falls back to English for Hindi readers", () => {
    const n = parseNotice({ active: true, text: { en: "Back soon", hi: null } })!;
    expect(noticeText(n, "hi")).toBe("Back soon");
    const both = parseNotice({ active: true, text: { en: "Back soon", hi: "जल्द वापस" } })!;
    expect(noticeText(both, "hi")).toBe("जल्द वापस");
    expect(noticeText(both, "en")).toBe("Back soon");
  });
});
