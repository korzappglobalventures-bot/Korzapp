import { describe, expect, it } from "vitest";
import {
  buildStorePatch,
  storeFormDefaults,
  storeFormSchema,
  type StoreFormSource,
} from "./store-profile";

const store: StoreFormSource = {
  display_name: "Rangoli Home Studio",
  description: "Pottery",
  maker_story: null,
  logo_path: null,
  grievance: { name: null, phone: "+919876543210", email: "a@b.in" },
};

const valid = {
  display_name: "Rangoli Home Studio",
  description: "",
  maker_story: "",
  grievance_name: "",
  grievance_phone: "",
  grievance_email: "a@b.in",
};

const errorOf = (patch: Partial<typeof valid>) => {
  const r = storeFormSchema.safeParse({ ...valid, ...patch });
  return r.success ? null : r.error.issues.map((i) => i.message);
};

describe("storeFormSchema", () => {
  it("accepts the minimum a store needs (a name and a grievance email)", () => {
    expect(storeFormSchema.safeParse(valid).success).toBe(true);
  });
  it.each([
    [{ display_name: "ab" }, "nameLength"],
    [{ display_name: "x".repeat(61) }, "nameLength"],
    [{ display_name: "   " }, "nameLength"],
    [{ description: "x".repeat(301) }, "descriptionTooLong"],
    [{ maker_story: "x".repeat(2001) }, "storyTooLong"],
    [{ grievance_name: "x".repeat(121) }, "grievanceNameTooLong"],
    [{ grievance_phone: "12345" }, "phoneInvalid"],
    [{ grievance_phone: "5876543210" }, "phoneInvalid"],
    [{ grievance_email: "" }, "emailRequired"],
    [{ grievance_email: "not-an-email" }, "emailInvalid"],
    [{ grievance_email: "a b@c.in" }, "emailInvalid"],
  ] as const)("rejects %j with %s", (patch, key) => {
    expect(errorOf(patch)).toContain(key);
  });
  it("accepts the limits exactly and a phone with a country code", () => {
    expect(
      errorOf({ display_name: "abc", description: "x".repeat(300), maker_story: "x".repeat(2000) }),
    ).toBeNull();
    expect(errorOf({ grievance_phone: "+91 98765 43210" })).toBeNull();
  });
});

describe("storeFormDefaults", () => {
  it("turns nulls into empty strings and drops +91", () => {
    expect(storeFormDefaults(store)).toEqual({
      display_name: "Rangoli Home Studio",
      description: "Pottery",
      maker_story: "",
      grievance_name: "",
      grievance_phone: "9876543210",
      grievance_email: "a@b.in",
    });
  });
});

describe("buildStorePatch", () => {
  const same = storeFormDefaults(store);
  it("is empty when nothing changed", () => {
    expect(buildStorePatch(store, same, undefined)).toEqual({});
  });
  it("sends only what changed, trimmed", () => {
    expect(
      buildStorePatch(
        store,
        { ...same, display_name: "  New Name ", maker_story: "Story" },
        undefined,
      ),
    ).toEqual({
      display_name: "New Name",
      maker_story: "Story",
    });
  });
  it("clears an emptied optional field with null and writes the phone in E.164", () => {
    expect(
      buildStorePatch(store, { ...same, description: "  ", grievance_phone: "" }, undefined),
    ).toEqual({
      description: null,
      grievance_phone: null,
    });
    expect(buildStorePatch(store, { ...same, grievance_phone: "9123456789" }, undefined)).toEqual({
      grievance_phone: "+919123456789",
    });
  });
  it("handles the logo: unchanged, new path, removed", () => {
    expect(buildStorePatch(store, same, undefined)).toEqual({});
    expect(buildStorePatch(store, same, "sellers/x/logo/y.webp")).toEqual({
      logo_path: "sellers/x/logo/y.webp",
    });
    expect(buildStorePatch({ ...store, logo_path: "p.webp" }, same, null)).toEqual({
      logo_path: null,
    });
    expect(buildStorePatch({ ...store, logo_path: "p.webp" }, same, "p.webp")).toEqual({});
  });
});
