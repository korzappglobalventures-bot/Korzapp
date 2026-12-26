import { describe, expect, it } from "vitest";
import { localiseCategories } from "./category-name";
import type { Category } from "./types";

const c = (over: Partial<Category>): Category => ({
  id: "1",
  parentId: null,
  slug: "pottery",
  name: "Pottery",
  nameHi: null,
  sortOrder: 1,
  depth: 1,
  ...over,
});

describe("localiseCategories", () => {
  it("keeps the English name in English", () => {
    expect(localiseCategories([c({ nameHi: "मिट्टी के बर्तन" })], "en")[0]?.name).toBe("Pottery");
  });
  it("uses the Hindi name in Hindi when set", () => {
    expect(localiseCategories([c({ nameHi: "मिट्टी के बर्तन" })], "hi")[0]?.name).toBe("मिट्टी के बर्तन");
  });
  it("falls back to English when no Hindi name is set", () => {
    expect(localiseCategories([c({})], "hi")[0]?.name).toBe("Pottery");
  });
});
