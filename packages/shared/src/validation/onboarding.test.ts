import { describe, expect, it } from "vitest";
import {
  citiesServedIn,
  createStoreSchema,
  GST_STATES,
  isServedCity,
  SERVED_CITIES,
  SERVED_STATES,
} from "./onboarding";

const ok = { display_name: "Rangoli Home Studio", tax_segment: "B", home_state_code: "08" };
const firstIssue = (v: unknown) => {
  const r = createStoreSchema.safeParse(v);
  return r.success ? null : r.error.issues.map((i) => `${String(i.path[0])}:${i.message}`);
};

describe("createStoreSchema", () => {
  it("accepts a valid store and trims the name", () => {
    const r = createStoreSchema.parse({ ...ok, display_name: "  Rangoli  " });
    expect(r.display_name).toBe("Rangoli");
  });
  it("needs a name of 3 to 60 characters", () => {
    expect(firstIssue({ ...ok, display_name: "ab" })).toEqual(["display_name:nameLength"]);
    expect(firstIssue({ ...ok, display_name: "x".repeat(61) })).toEqual([
      "display_name:nameLength",
    ]);
    expect(firstIssue({ ...ok, display_name: "x".repeat(60) })).toBeNull();
  });
  it("needs a segment A, B or C", () => {
    for (const s of ["", "D", "a"])
      expect(firstIssue({ ...ok, tax_segment: s })).toEqual(["tax_segment:segmentRequired"]);
    for (const s of ["A", "B", "C"]) expect(firstIssue({ ...ok, tax_segment: s })).toBeNull();
  });
  it("needs a real GST state code", () => {
    for (const c of ["", "25", "28", "99", "8"])
      expect(firstIssue({ ...ok, home_state_code: c })).toEqual(["home_state_code:stateRequired"]);
  });
  it("Korza serves Kota, Rajasthan only today: a real but unserved GST code is also refused", () => {
    for (const c of ["27", "07", "29"])
      expect(firstIssue({ ...ok, home_state_code: c })).toEqual(["home_state_code:stateRequired"]);
  });
  it("lists each state code once", () => {
    const codes = GST_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(GST_STATES.find((s) => s.code === "08")?.name).toBe("Rajasthan");
  });
});

describe("SERVED_LOCATIONS (Kota, Rajasthan only)", () => {
  it("lists exactly one served state, Rajasthan", () => {
    expect(SERVED_STATES).toEqual([{ code: "08", name: "Rajasthan" }]);
  });
  it("lists Kota as the only city served in Rajasthan", () => {
    expect(citiesServedIn("08")).toEqual(["Kota"]);
  });
  it("lists Kota as the only city in the flat, state-independent list", () => {
    expect(SERVED_CITIES).toEqual(["Kota"]);
  });
  it("lists no city served in any other state", () => {
    expect(citiesServedIn("27")).toEqual([]);
  });
  it("matches the city ignoring case and surrounding space", () => {
    expect(isServedCity("08", "Kota")).toBe(true);
    expect(isServedCity("08", "  KOTA  ")).toBe(true);
    expect(isServedCity("08", "kota")).toBe(true);
  });
  it("refuses another city or another state", () => {
    expect(isServedCity("08", "Jaipur")).toBe(false);
    expect(isServedCity("27", "Kota")).toBe(false);
  });
});
