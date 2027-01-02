import { describe, expect, it } from "vitest";
import {
  activeFilterCount,
  clearedQueryHref,
  clearedFilters,
  decodeTrail,
  emptyState,
  isQueryTooShort,
  encodeTrail,
  nextPageState,
  normalizeQuery,
  pageNumber,
  paiseToRupees,
  parseSearchParams,
  previousPageState,
  rupeesToPaise,
  searchHref,
  suggestionState,
  toRpcArgs,
  toSearchParams,
} from "./params";

describe("rupees <-> paise", () => {
  it.each([
    ["199", 19900],
    ["199.5", 19950],
    ["199.05", 19905],
    ["1,999", 199900],
    ["0", 0],
    [" 12 ", 1200],
  ])("%s -> %i paise", (input, paise) => {
    expect(rupeesToPaise(input)).toBe(paise);
  });

  it.each(["", "abc", "-5", "1e3", "12.345", "1.", ".5", "1234567890", "+5"])(
    "rejects %j",
    (input) => {
      expect(rupeesToPaise(input)).toBeNull();
    },
  );

  it("formats paise back to the URL form", () => {
    expect(paiseToRupees(19900)).toBe("199");
    expect(paiseToRupees(19950)).toBe("199.50");
    expect(paiseToRupees(19905)).toBe("199.05");
    expect(paiseToRupees(0)).toBe("0");
  });

  it("round-trips", () => {
    for (const p of [0, 1, 99, 100, 12345, 99999900]) {
      expect(rupeesToPaise(paiseToRupees(p))).toBe(p);
    }
  });
});

describe("normalizeQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(normalizeQuery("  brass   diya \n set ")).toBe("brass diya set");
  });
  it("keeps Devanagari and mixed text intact", () => {
    expect(normalizeQuery("दीया set")).toBe("दीया set");
  });
  it("caps the length by code point", () => {
    const long = "दी".repeat(200);
    expect(Array.from(normalizeQuery(long)).length).toBeLessThanOrEqual(100);
  });
  it("handles undefined", () => {
    expect(normalizeQuery(undefined)).toBe("");
  });
});

describe("parseSearchParams", () => {
  it("returns defaults for an empty URL", () => {
    expect(parseSearchParams({})).toEqual(emptyState());
  });

  it("reads every param", () => {
    const s = parseSearchParams({
      q: "diya",
      category: "handicrafts",
      min: "100",
      max: "900.50",
      origin: "in",
      stock: "1",
      sort: "price_asc",
      after: "C2",
      trail: "C1",
    });
    expect(s).toEqual({
      q: "diya",
      category: "handicrafts",
      minPaise: 10000,
      maxPaise: 90050,
      origin: "IN",
      brand: null,
      diet: null,
      gender: null,
      material: null,
      inStockOnly: true,
      minRating: null,
      deliverable: false,
      sort: "price_asc",
      after: "C2",
      trail: ["C1"],
    });
  });

  it("ignores bad values instead of failing", () => {
    const s = parseSearchParams({
      category: "bad slug!",
      min: "abc",
      origin: "INDIA",
      stock: "yes",
      sort: "random",
      after: "has space",
    });
    expect(s).toEqual(emptyState());
  });

  it("swaps an inverted price range", () => {
    const s = parseSearchParams({ min: "500", max: "100" });
    expect([s.minPaise, s.maxPaise]).toEqual([10000, 50000]);
  });

  it("takes the first of a repeated param", () => {
    expect(parseSearchParams({ q: ["one", "two"] }).q).toBe("one");
  });

  it("drops a trail that has no current cursor", () => {
    expect(parseSearchParams({ trail: "C1" }).trail).toEqual([]);
  });
});

describe("cursor trail", () => {
  it("encodes and decodes cursors that contain commas and symbols", () => {
    const cursors = ["a,b", "x=y/z+1", "plain"];
    expect(decodeTrail(encodeTrail(cursors))).toEqual(cursors);
  });

  it("drops the whole trail when one entry is malformed", () => {
    expect(decodeTrail("ok,%E0%A4%A")).toEqual([]);
    expect(decodeTrail("ok,has%20space")).toEqual([]);
  });

  it("walks forward and back through pages", () => {
    const p1 = parseSearchParams({ q: "diya" });
    expect(pageNumber(p1)).toBe(1);
    expect(previousPageState(p1)).toBeNull();

    const p2 = nextPageState(p1, "C1");
    expect(p2.after).toBe("C1");
    expect(p2.trail).toEqual([]);
    expect(pageNumber(p2)).toBe(2);

    const p3 = nextPageState(p2, "C2");
    expect(p3.after).toBe("C2");
    expect(p3.trail).toEqual(["C1"]);
    expect(pageNumber(p3)).toBe(3);

    const back2 = previousPageState(p3);
    expect(back2).toMatchObject({ after: "C1", trail: [] });
    const back1 = previousPageState(back2!);
    expect(back1).toMatchObject({ after: null, trail: [] });
    expect(pageNumber(back1!)).toBe(1);
  });

  it("survives a URL round trip", () => {
    const p3 = nextPageState(nextPageState(parseSearchParams({ q: "diya" }), "C,1"), "C2/=");
    const url = searchHref("en", p3);
    const params = Object.fromEntries(new URL(url, "http://x").searchParams);
    expect(parseSearchParams(params)).toEqual(p3);
    expect(p3.trail).toEqual(["C,1"]);
  });
});

describe("URL and RPC building", () => {
  it("omits defaults and keeps the locale prefix", () => {
    expect(searchHref("en", { q: "diya" })).toBe("/search?q=diya");
    expect(searchHref("hi", { q: "दीया" })).toBe(`/hi/search?q=${encodeURIComponent("दीया")}`);
  });

  it("writes filters in a stable order", () => {
    const s = {
      ...emptyState("diya"),
      category: "c",
      minPaise: 10000,
      origin: "IN",
      inStockOnly: true,
      sort: "newest" as const,
    };
    expect(toSearchParams(s).toString()).toBe(
      "q=diya&category=c&min=100&origin=IN&stock=1&sort=newest",
    );
  });

  it("maps state to the RPC contract", () => {
    const s = {
      ...emptyState("diya"),
      category: "c",
      minPaise: 10000,
      maxPaise: 50000,
      origin: "IN",
      inStockOnly: true,
      sort: "price_desc" as const,
      after: "C1",
    };
    expect(toRpcArgs(s)).toEqual({
      p_query: "diya",
      p_filters: {
        category_slug: "c",
        price_min_paise: 10000,
        price_max_paise: 50000,
        origin_country: "IN",
        in_stock_only: true,
      },
      p_sort: "price_desc",
      p_limit: 24,
      p_pincode: null,
      p_after: "C1",
    });
  });

  it("reads, writes and sends the rating filter", () => {
    expect(parseSearchParams({ q: "x", rating: "4" }).minRating).toBe(4);
    for (const bad of ["0", "5", "4.5", "x", "", "44", "-1"]) {
      expect(parseSearchParams({ q: "x", rating: bad }).minRating).toBeNull();
    }
    const s = { ...emptyState("diya"), minRating: 3 as const };
    expect(toSearchParams(s).toString()).toBe("q=diya&rating=3");
    expect(toRpcArgs(s).p_filters).toEqual({ min_rating: 3 });
    expect(activeFilterCount(s)).toBe(1);
    expect(clearedFilters(s).minRating).toBeNull();
  });

  it("reads, writes and sends the brand filter", () => {
    expect(parseSearchParams({ q: "x", brand: "Alpha Weaves" }).brand).toBe("Alpha Weaves");
    expect(parseSearchParams({ q: "x", brand: "  Alpha \n  Weaves  " }).brand).toBe("Alpha Weaves");
    expect(parseSearchParams({ q: "x", brand: ["Alpha", "Beta"] }).brand).toBe("Alpha");
    for (const bad of ["", "   ", "\u0000\u0007"]) {
      expect(parseSearchParams({ q: "x", brand: bad }).brand).toBeNull();
    }
    expect(parseSearchParams({ q: "x" }).brand).toBeNull();
    // cut at the RPC limit by code point, so Devanagari never splits
    const long = parseSearchParams({ q: "x", brand: "ब".repeat(150) }).brand;
    expect(Array.from(long ?? "").length).toBe(100);
    const s = { ...emptyState("diya"), brand: "Alpha & Co" };
    expect(toSearchParams(s).toString()).toBe("q=diya&brand=Alpha+%26+Co");
    expect(parseSearchParams(Object.fromEntries(toSearchParams(s))).brand).toBe("Alpha & Co");
    expect(toRpcArgs(s).p_filters).toEqual({ brand: "Alpha & Co" });
    expect(activeFilterCount(s)).toBe(1);
    expect(clearedFilters(s).brand).toBeNull();
  });

  it("reads and sends the rating sort", () => {
    expect(parseSearchParams({ q: "x", sort: "rating" }).sort).toBe("rating");
    expect(toSearchParams({ ...emptyState("x"), sort: "rating" }).toString()).toBe(
      "q=x&sort=rating",
    );
    expect(toRpcArgs({ ...emptyState("x"), sort: "rating" }).p_sort).toBe("rating");
    expect(clearedFilters({ ...emptyState("x"), sort: "rating" }).sort).toBe("rating");
  });

  it("sends an empty filters object when none are set", () => {
    expect(toRpcArgs(emptyState("diya")).p_filters).toEqual({});
  });
});

describe("suggestionState (a did-you-mean link)", () => {
  it("searches the suggested text with no filters, no cursor, the same sort", () => {
    const s = {
      ...emptyState("kolhapri chapal"),
      sort: "price_asc" as const,
      maxPaise: 100,
      inStockOnly: true,
      minRating: 4 as const,
      after: "C2",
      trail: ["C1"],
    };
    const n = suggestionState(s, "kolhapuri chappal");
    expect(n.q).toBe("kolhapuri chappal");
    expect(n.sort).toBe("price_asc");
    expect(activeFilterCount(n)).toBe(0);
    expect(n.after).toBeNull();
    expect(n.trail).toEqual([]);
  });
});

describe("the deliverable filter", () => {
  it("is read from ?deliver=1, written back, and counted as a filter", () => {
    expect(parseSearchParams({ q: "x", deliver: "1" }).deliverable).toBe(true);
    for (const bad of ["0", "true", "", "yes"])
      expect(parseSearchParams({ q: "x", deliver: bad }).deliverable).toBe(false);
    const s = { ...emptyState("diya"), deliverable: true };
    expect(toSearchParams(s).toString()).toBe("q=diya&deliver=1");
    expect(activeFilterCount(s)).toBe(1);
    expect(clearedFilters(s).deliverable).toBe(false);
  });

  it("is sent to the database only together with a pincode, and the pincode only then", () => {
    const s = { ...emptyState("diya"), deliverable: true };
    expect(toRpcArgs(s, "560001").p_filters).toEqual({ deliverable_only: true });
    expect(toRpcArgs(s, "560001").p_pincode).toBe("560001");
    expect(toRpcArgs(s).p_filters).toEqual({});
    expect(toRpcArgs(s).p_pincode).toBeNull();
    expect(toRpcArgs(emptyState("diya"), "560001").p_pincode).toBeNull();
    expect(toRpcArgs(emptyState("diya"), "560001").p_filters).toEqual({});
  });
});

describe("isQueryTooShort", () => {
  it("is false for an empty query (the prompt state handles that)", () => {
    expect(isQueryTooShort("")).toBe(false);
  });
  it("is true for one character, in any script", () => {
    expect(isQueryTooShort("a")).toBe(true);
    expect(isQueryTooShort("क")).toBe(true);
  });
  it("is false from two characters (the same rule as the suggest box)", () => {
    expect(isQueryTooShort("ab")).toBe(false);
    expect(isQueryTooShort("घी")).toBe(false);
  });
});

describe("the diet, gender and material filters", () => {
  it("reads, writes and sends each one", () => {
    const sp = { q: "atta", diet: "Vegetarian", gender: "Women", material: "Brass" };
    const s = parseSearchParams(sp);
    expect([s.diet, s.gender, s.material]).toEqual(["Vegetarian", "Women", "Brass"]);
    expect(toSearchParams(s).toString()).toBe("q=atta&diet=Vegetarian&gender=Women&material=Brass");
    expect(parseSearchParams(Object.fromEntries(toSearchParams(s)))).toEqual(s);
    expect(toRpcArgs(s).p_filters).toEqual({
      diet: "Vegetarian",
      gender: "Women",
      material: "Brass",
    });
  });
  it("cleans a value: control characters, repeated spaces, a list, an empty one and a long one", () => {
    expect(parseSearchParams({ q: "x", diet: "  Non-\n  vegetarian " }).diet).toBe(
      "Non- vegetarian",
    );
    expect(parseSearchParams({ q: "x", gender: ["Men", "Women"] }).gender).toBe("Men");
    expect(parseSearchParams({ q: "x", material: "   " }).material).toBeNull();
    expect(parseSearchParams({ q: "x" }).diet).toBeNull();
    expect(
      Array.from(parseSearchParams({ q: "x", material: "ब".repeat(90) }).material ?? ""),
    ).toHaveLength(60);
  });
  it("counts as a filter, is dropped by clearing, and is never sent when empty", () => {
    const s = { ...emptyState("atta"), diet: "Vegetarian", material: "Brass" };
    expect(activeFilterCount(s)).toBe(2);
    expect(clearedFilters(s).diet).toBeNull();
    expect(clearedFilters(s).material).toBeNull();
    expect(toRpcArgs(emptyState("atta")).p_filters).toEqual({});
    expect(searchHref("en", { q: "atta", gender: "Men" })).toContain("gender=Men");
  });
});

describe("clearedQueryHref (the header box emptied on a results page)", () => {
  const sp = (q: string) => new URLSearchParams(q);
  it("drops the query and paging, keeps the filters and sort", () => {
    const href = clearedQueryHref(
      "en",
      sp("q=diya&category=pooja&min=100&stock=1&sort=price_asc&after=C2&trail=C1"),
    );
    expect(href).toBe("/search?category=pooja&min=100&stock=1&sort=price_asc");
  });
  it("is the bare search page when nothing else is set", () => {
    expect(clearedQueryHref("en", sp("q=diya"))).toBe("/search");
  });
  it("uses the locale prefix and ignores junk params", () => {
    expect(clearedQueryHref("hi", sp("q=x&category=%3Cscript%3E&origin=india"))).toBe("/hi/search");
  });
});
