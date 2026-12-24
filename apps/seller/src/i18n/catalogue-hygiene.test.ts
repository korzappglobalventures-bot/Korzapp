import { getMessages, locales } from "@korza/i18n";
import { describe, expect, it } from "vitest";
import { SELLER_NAMESPACES } from "./namespaces";

type Tree = { [key: string]: string | Tree };

function walk(
  tree: Tree,
  prefix: string,
  visit: (path: string, key: string, value: string | Tree) => void,
) {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}/${key}` : key;
    visit(path, key, value);
    if (typeof value !== "string") walk(value, path, visit);
  }
}

describe.each(locales)("seller messages (%s)", (locale) => {
  const messages = getMessages(locale, SELLER_NAMESPACES) as unknown as Tree;

  // use-intl reads a dot as nesting and throws INVALID_KEY on every screen when a key contains one.
  it("has no message key with a dot in it", () => {
    const bad: string[] = [];
    walk(messages, "", (path, key) => {
      if (key.includes(".")) bad.push(path);
    });
    expect(bad).toEqual([]);
  });

  // Internal notes ([TBD], [VERIFY]) and project wording must never reach a seller (wave 1 T11).
  it("shows no internal note or project wording", () => {
    const bad: string[] = [];
    walk(messages, "", (path, _key, value) => {
      if (typeof value === "string" && /\[(TBD|VERIFY)|client's CA|क्लाइंट के CA/i.test(value))
        bad.push(path);
    });
    expect(bad).toEqual([]);
  });
});
