import { describe, expect, it } from "vitest";
import { catalogues, getMessages, isLocale, locales } from "./index";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, flatten(value, path));
  }
  return out;
}

const placeholders = (message: string) =>
  [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("message catalogues", () => {
  const en = flatten(catalogues.en as unknown as Tree);

  it.each(locales.filter((l) => l !== "en"))("%s has exactly the same keys as en", (locale) => {
    const other = flatten(catalogues[locale] as unknown as Tree);
    expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
  });

  it.each(locales.filter((l) => l !== "en"))("%s uses the same placeholders as en", (locale) => {
    const other = flatten(catalogues[locale] as unknown as Tree);
    for (const [key, message] of Object.entries(en)) {
      expect(placeholders(other[key] ?? ""), `placeholders of ${key}`).toEqual(
        placeholders(message),
      );
    }
  });

  it.each(locales)("%s has no empty message and balanced braces", (locale) => {
    for (const [key, message] of Object.entries(flatten(catalogues[locale] as unknown as Tree))) {
      expect(message.trim(), key).not.toBe("");
      expect(message.split("{").length, `braces in ${key}`).toBe(message.split("}").length);
    }
  });

  it("keeps Hindi free of Latin-only copies of the English text", () => {
    const hi = flatten(catalogues.hi as unknown as Tree);
    for (const key of Object.keys(en)) {
      if (key === "common.brand") continue; // the brand name is not translated
      expect(hi[key], `${key} is still English`).not.toBe(en[key]);
    }
  });
});

describe("helpers", () => {
  it("recognises only supported locales", () => {
    expect(isLocale("en")).toBe(true);
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });

  it("returns only the requested namespaces", () => {
    const m = getMessages("hi", ["auth"]);
    expect(Object.keys(m)).toEqual(["auth"]);
    expect(m.auth.phone.label).toBe("मोबाइल नंबर");
  });
});
