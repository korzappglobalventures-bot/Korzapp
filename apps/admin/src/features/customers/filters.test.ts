import { describe, expect, it } from "vitest";
import { classifySearch, parseCustomersSearch } from "./filters";

describe("parseCustomersSearch", () => {
  it("keeps a trimmed query, a known status and a non-default sort", () => {
    expect(parseCustomersSearch({ q: "  asha ", status: "suspended", sort: "name" })).toEqual({
      q: "asha",
      status: "suspended",
      sort: "name",
    });
  });
  it("drops unknown values, an empty query and the default sort", () => {
    expect(parseCustomersSearch({ q: "   ", status: "banned", sort: "newest" })).toEqual({});
    expect(parseCustomersSearch({ q: 5, status: 3, sort: [] })).toEqual({});
  });
  it("cuts a very long query to the 80 characters the database accepts", () => {
    expect(parseCustomersSearch({ q: "x".repeat(200) }).q).toHaveLength(80);
  });
});

describe("classifySearch (mirrors the database split)", () => {
  it.each([
    ["9900127001", "phone"],
    ["+91 99001 27001", "phone"],
    ["09900127001", "phone"],
    ["919900127001", "phone"],
    ["KZ-C0127A0001", "order"],
    ["kz-c0127a0001", "order"],
    ["T-2026-000123", "ticket"],
    ["GRV-2026-000123", "grievance"],
    ["c0127000-0000-7000-8000-000000000001", "id"],
    ["Asha", "name"],
    ["zz0", "name"],
  ])("%s is a %s search", (q, kind) => {
    expect(classifySearch(q)).toEqual({ kind });
  });

  it.each(["99001", "99001270011", "5900127001", "+91 12345"])(
    "%s is refused as an incomplete phone number",
    (q) => {
      expect(classifySearch(q)).toEqual({ problem: "phone_incomplete" });
    },
  );

  it.each(["a", "zz", " ab "])("%s is refused as too short for a name", (q) => {
    expect(classifySearch(q)).toEqual({ problem: "name_too_short" });
  });
});
