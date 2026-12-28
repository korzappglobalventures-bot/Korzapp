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

  const LATIN_IN_HINDI = new Set([
    "MRP",
    "HSN",
    "GST",
    "UPI",
    "NEFT",
    "IMPS",
    "RTGS",
    "UTR",
    "COD",
    "KYC",
    "OTP",
    "PAN",
    "CSV",
  ]);
  it("keeps Hindi free of Latin-only copies of the English text", () => {
    const hi = flatten(catalogues.hi as unknown as Tree);
    for (const key of Object.keys(en)) {
      if (key === "common.brand") continue; // the brand name is not translated
      // docs/HINDI-GLOSSARY.md: these abbreviations stay in Latin script in Hindi, so a message that is only one of them
      // is the same in both languages on purpose.
      if (LATIN_IN_HINDI.has(en[key] ?? "")) continue;
      expect(hi[key], `${key} is still English`).not.toBe(en[key]);
    }
  });
});

describe("Hindi review rules", () => {
  const en = flatten(catalogues.en as unknown as Tree);
  const hi = flatten(catalogues.hi as unknown as Tree);

  it("writes borrowed words one way (see docs/HINDI-GLOSSARY.md)", () => {
    // the variants on the left were found in the catalogues and unified to the spelling used most
    const variants: Record<string, string> = {
      रिफंड: "रिफ़ंड",
      डिपॉजिट: "डिपॉज़िट",
      फोटो: "फ़ोटो",
      नोटिफिकेशन: "सूचना",
      नोटिफ़िकेशन: "सूचना",
      कैंसिल: "रद्द",
      पेमेंट: "भुगतान",
      सेलर: "विक्रेता",
      कस्टमर: "ग्राहक",
    };
    for (const [key, message] of Object.entries(hi)) {
      for (const [bad, good] of Object.entries(variants)) {
        expect(message.includes(bad), `${key} uses "${bad}", write "${good}"`).toBe(false);
      }
    }
  });

  it("has Devanagari in every message that has words (only the brand name stays Latin)", () => {
    for (const [key, message] of Object.entries(hi)) {
      if (key === "common.brand") continue;
      const words = message.replace(/\{[^}]*\}/g, "");
      if (/[a-z]{3,}/.test(words))
        expect(/[\u0900-\u097F]/.test(message), `${key} has no Hindi`).toBe(true);
    }
  });

  it("keeps the Devanagari danda out of English text", () => {
    for (const [key, message] of Object.entries(en))
      expect(message.includes("।"), `${key} has a danda in English`).toBe(false);
  });
});

describe("plural messages", () => {
  const en = flatten(catalogues.en as unknown as Tree);
  const hi = flatten(catalogues.hi as unknown as Tree);
  const pluralVars = (m: string) =>
    [...m.matchAll(/\{(\w+),\s*plural,/g)]
      .map((x) => x[1]!)
      .sort()
      .join("|");

  it("gives every plural an 'other' branch and the same variables in English and Hindi", () => {
    for (const [key, message] of Object.entries(hi)) {
      if (!/,\s*plural,/.test(message)) continue;
      expect(/\bother\s*\{/.test(message), `${key} has a plural with no 'other' branch`).toBe(true);
      expect(pluralVars(message), `${key} counts a different variable than English`).toBe(
        pluralVars(en[key] ?? ""),
      );
    }
    for (const [key, message] of Object.entries(en)) {
      if (!/,\s*plural,/.test(message)) continue;
      expect(/\bother\s*\{/.test(message), `${key} (en) has a plural with no 'other' branch`).toBe(
        true,
      );
    }
  });

  it("writes the words of a Hindi plural branch in Devanagari", () => {
    for (const [key, message] of Object.entries(hi)) {
      if (!/,\s*plural,/.test(message)) continue;
      for (const branch of message.matchAll(
        /(?:=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g,
      )) {
        const text = branch[1]!.replace(/#/g, "").trim();
        if (text === "") continue;
        if (/[A-Za-z]{3,}/.test(text) && !/[\u0900-\u097F]/.test(text))
          throw new Error(`${key}: a plural branch has no Hindi: "${text}"`);
      }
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
