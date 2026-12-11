import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { catalogues } from "@korza/i18n";
import { describe, expect, it } from "vitest";
import { SORTS } from "./params";

// Guard: every literal key the search UI asks for exists in en and hi, so no raw key such as
// "page.emptyTitle" can ever reach the page. Regex over source, like the orders-keys test.

type Tree = { [key: string]: string | Tree };

function has(tree: Tree, path: string): boolean {
  let node: string | Tree | undefined = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object") return false;
    node = node[part];
  }
  return typeof node === "string";
}

const dir = dirname(fileURLToPath(import.meta.url));
const sources = [
  ...readdirSync(dir)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => join(dir, f)),
  join(dir, "..", "..", "app", "[locale]", "(shop)", "how-we-rank", "page.tsx"),
  join(dir, "..", "..", "app", "[locale]", "(shop)", "search", "page.tsx"),
];

describe("search i18n keys", () => {
  const keys = new Set<string>();
  for (const file of sources) {
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/\bt\(\s*"([\w.]+)"/g)) keys.add(m[1] as string);
  }
  for (const s of SORTS) keys.add(`filters.sortOptions.${s}`);
  for (const k of ["query", "category", "product"]) keys.add(`box.kind.${k}`);

  it("finds the keys in the source", () => {
    expect(keys.size).toBeGreaterThan(30);
  });

  it.each(["en", "hi"] as const)("every key used exists in %s", (locale) => {
    const tree = catalogues[locale].search as unknown as Tree;
    const missing = [...keys].filter((k) => !has(tree, k));
    expect(missing).toEqual([]);
  });
});
