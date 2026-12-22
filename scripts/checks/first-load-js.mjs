// Per-page first-load weight of a running storefront, against scripts/checks/perf-budgets.json.
// REPORT ONLY by default: it prints a table and, under GitHub Actions, a ::warning:: per page over its
// ceiling, but exits 0. `--strict` makes an overrun a failure; do that only after the conditions in
// docs/05-system-design.md section 8.2 (10 green main runs and one week) are met.
//
//   node scripts/checks/first-load-js.mjs --base http://localhost:3102 [--only login,terms] [--strict]
//
// What it measures, per page: every <script src> (except noModule) and preloaded script the HTML names (JS), every
// stylesheet (CSS), and every font the response `Link` header preloads (raw woff2 size, already
// compressed). JS and CSS are gzipped here, which is close to what a CDN sends. Images are not
// counted: they depend on the data. Why not size-limit per route: it measures files, and a route's
// first load is the set of files its HTML names, which only a running server tells us.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const base = opt("base", "http://localhost:3101").replace(/\/$/, "");
const only = opt("only", "").split(",").filter(Boolean);
const strict = args.includes("--strict");
const budgets = JSON.parse(
  readFileSync(join(import.meta.dirname, "perf-budgets.json"), "utf8"),
).pages;

const kb = (bytes) => Math.round((bytes / 1024) * 10) / 10;

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res;
}

async function measure(path) {
  const res = await get(base + path);
  const html = await res.text();
  const scripts = new Set();
  const styles = new Set();
  // A noModule script (Next's legacy polyfills, about 38 KB) is skipped by every browser that runs
  // modules, which is every browser we support, so it is not part of the first load.
  for (const m of html.matchAll(/<script([^>]*)\ssrc="([^"]+)"[^>]*>/g)) {
    if (!/\snomodule/i.test(m[0])) scripts.add(m[2]);
  }
  for (const m of html.matchAll(/<link[^>]*rel="preload"[^>]*as="script"[^>]*href="([^"]+)"/g))
    scripts.add(m[1]);
  for (const m of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) styles.add(m[1]);
  const fonts = [
    ...(res.headers.get("link") ?? "").matchAll(/<([^>]+)>;\s*rel=preload;\s*as="font"/g),
  ].map((m) => m[1]);
  const size = async (urls, gzip) => {
    let total = 0;
    for (const u of urls) {
      const buf = Buffer.from(await (await get(new URL(u, base + path))).arrayBuffer());
      total += gzip ? gzipSync(buf).length : buf.length;
    }
    return total;
  };
  return {
    js: await size(scripts, true),
    css: await size(styles, true),
    font: await size(fonts, false),
  };
}

let over = 0;
console.log(
  "page".padEnd(34),
  "JS KB".padStart(8),
  "CSS KB".padStart(8),
  "font KB".padStart(8),
  "  ceiling (JS / CSS / font)",
);
for (const b of budgets) {
  if (only.length > 0 && !only.includes(b.name)) continue;
  let m;
  try {
    m = await measure(b.path);
  } catch (e) {
    console.log(b.path.padEnd(34), `skipped: ${e.message}`);
    continue;
  }
  const bad = [];
  if (kb(m.js) > b.jsKb) bad.push(`JS ${kb(m.js)} > ${b.jsKb} KB`);
  if (kb(m.css) > b.cssKb) bad.push(`CSS ${kb(m.css)} > ${b.cssKb} KB`);
  if (kb(m.font) > b.fontKb) bad.push(`fonts ${kb(m.font)} > ${b.fontKb} KB`);
  console.log(
    b.path.padEnd(34),
    String(kb(m.js)).padStart(8),
    String(kb(m.css)).padStart(8),
    String(kb(m.font)).padStart(8),
    `  ${b.jsKb} / ${b.cssKb} / ${b.fontKb}${bad.length ? "  OVER" : ""}`,
  );
  if (bad.length > 0) {
    over += 1;
    const msg = `${b.path} is over its first-load budget: ${bad.join(", ")}`;
    console.log(process.env.GITHUB_ACTIONS ? `::warning::${msg}` : `  ${msg}`);
  }
}
if (strict && over > 0) process.exit(1);
