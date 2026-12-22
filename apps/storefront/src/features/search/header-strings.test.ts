import { describe, expect, it } from "vitest";
import { HEADER_KEYS, MAX_SUGGESTIONS, headerT } from "./header-strings";
import { headerStrings } from "./header-strings-server";
import { searchT } from "./search-t";

describe("headerStrings", () => {
  it.each(["en", "hi"] as const)(
    "gives every key the same text as the translator (%s)",
    (locale) => {
      const t = searchT(locale);
      const strings = headerStrings(locale);
      const ht = headerT(strings);
      for (const key of HEADER_KEYS) {
        if (key === "header.deliverTo" || key === "pincode.current") continue;
        expect(ht(key), key).toBe(t(key));
      }
    },
  );

  it.each(["en", "hi"] as const)(
    "fills {pincode} in the translator's word order (%s)",
    (locale) => {
      const t = searchT(locale);
      const ht = headerT(headerStrings(locale));
      for (const key of ["header.deliverTo", "pincode.current"] as const) {
        expect(ht(key, { pincode: "324001" })).toBe(t(key, { pincode: "324001" }));
      }
    },
  );

  it.each(["en", "hi"] as const)("formats the suggestion count for 0 to the cap (%s)", (locale) => {
    const t = searchT(locale);
    const ht = headerT(headerStrings(locale));
    for (let count = 0; count <= MAX_SUGGESTIONS; count++) {
      expect(ht("box.suggestionsCount", { count })).toBe(t("box.suggestionsCount", { count }));
    }
  });

  it("says one or many correctly in English", () => {
    const ht = headerT(headerStrings("en"));
    expect(ht("box.suggestionsCount", { count: 1 })).toMatch(/^1 suggestion available/);
    expect(ht("box.suggestionsCount", { count: 3 })).toMatch(/^3 suggestions available/);
  });
});
