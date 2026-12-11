import { describe, expect, it } from "vitest";
import { createStoreSchema, GST_STATES } from "./onboarding";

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
  it("lists each state code once", () => {
    const codes = GST_STATES.map((s) => s.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(GST_STATES.find((s) => s.code === "08")?.name).toBe("Rajasthan");
  });
});
