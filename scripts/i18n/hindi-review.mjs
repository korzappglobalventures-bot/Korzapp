#!/usr/bin/env node
// Tools for the native Hindi review (docs/hindi-review/README.md). No dependencies, no network, writes nothing unless told to.
//
//   node scripts/i18n/hindi-review.mjs prep [--out docs/hindi-review/PRE-REVIEW.md]
//       Mechanical pre-check for the reviewer: which sheet rows are stale (the Hindi in the sheet is no longer what the app shows),
//       which live Hindi strings no sheet lists, spellings of one word that differ across the catalogues, English words left in
//       Latin letters, and a few punctuation and tone slips. It judges nothing about wording: that is the native speaker's job.
//
//   node scripts/i18n/hindi-review.mjs apply <sheet.csv> [--write]
//       Reads a sheet the reviewer filled in. Verdict `ok` marks a row as read; verdict `change` with a suggestion replaces the Hindi
//       text in packages/i18n/locales/hi/<namespace>.json. Dry run unless --write. A suggestion that loses or adds a {placeholder}
//       is refused. A row whose sheet text no longer matches the app (someone edited it since) is skipped and reported.
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const HI_DIR = join(ROOT, "packages/i18n/locales/hi");
const EN_DIR = join(ROOT, "packages/i18n/locales/en");
const SHEETS = join(ROOT, "docs/hindi-review");

// ---------- small helpers ----------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    if (row.some((x) => x !== "")) rows.push(row);
  }
  return rows;
}

function flatten(obj, prefix = "", out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else out[key] = String(v);
  }
  return out;
}

function loadLocale(dir) {
  const byNs = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    byNs[f.slice(0, -5)] = flatten(JSON.parse(readFileSync(join(dir, f), "utf8")));
  }
  return byNs;
}

// Variable names only: "{count}" and "{count, plural, one {#...}}" both give "count"; the branch texts inside a plural are not variables.
const placeholders = (s) =>
  [...new Set([...s.matchAll(/\{(\w+)\s*[,}]/g)].map((m) => m[1]))].sort().join("|");
const norm = (s) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** The sheets name a key either relative to its namespace ("title") or with the namespace in front ("adminToasts.config.proposed"). */
const underscoreCache = new WeakMap();
function underscored(flatNs) {
  if (!underscoreCache.has(flatNs)) {
    const m = new Map();
    for (const k of Object.keys(flatNs)) m.set(k.replace(/\./g, "_"), k);
    underscoreCache.set(flatNs, m);
  }
  return underscoreCache.get(flatNs);
}
/** Older sheets wrote a nested key with underscores (tabs_overview for tabs.overview); resolve both forms. */
function resolveKey(ns, key, flat) {
  const f = flat[ns];
  if (!f) return null;
  const bare = key.startsWith(ns + ".") && !(key in f) ? key.slice(ns.length + 1) : key;
  if (bare in f) return bare;
  return underscored(f).get(bare) ?? underscored(f).get(bare.replace(/\./g, "_")) ?? null;
}

function readSheet(file) {
  const rows = parseCsv(readFileSync(file, "utf8"));
  const head = rows.shift().map((h) => h.trim());
  const col = (name) => head.indexOf(name);
  // The wave sheets have key (namespace first), en, hi_draft, note and no reviewer columns: give them a namespace column.
  if (col("namespace") < 0 && col("hi_draft") >= 0 && col("key") >= 0) {
    head.push("namespace");
    for (const r of rows) r.push((r[col("key")] ?? "").split(".")[0]);
  }
  const idx = {
    ns: col("namespace"),
    key: col("key"),
    hi: col("hindi") >= 0 ? col("hindi") : col("hi_draft"),
    verdict: head.findIndex((h) => h === "reviewer_verdict" || h === "verdict"),
    suggestion: head.findIndex((h) => h === "reviewer_suggestion" || h === "suggestion"),
  };
  return { head, idx, rows };
}

function sheetFiles() {
  return readdirSync(SHEETS)
    .filter((f) => f.endsWith(".csv") && f !== "search-synonyms-hindi.csv")
    .sort();
}

// ---------- prep ----------
const ALLOWED_LATIN = new Set(
  "MRP HSN GST UPI NEFT IMPS RTGS UTR COD KYC OTP PAN CSV PDF PIN SMS URL ID FSSAI BIS IFSC AAL2 SKU API WhatsApp Korza GSTIN Udyam QR EAN GPS TCS TDS CCPA HTML JPG PNG WebP kcal ml kg g cm mm km gm mg UTC IST AWB RTO NDR UPC ISBN ASIN TBD VERIFY".split(
    " ",
  ),
);
const KEEP_LATIN = /^[A-Z0-9]{2,}$/;

function prep(outPath) {
  const hi = loadLocale(HI_DIR);
  const en = loadLocale(EN_DIR);
  const live = new Map(); // "ns\u0000key" -> hindi
  for (const [ns, flat] of Object.entries(hi))
    for (const [k, v] of Object.entries(flat)) live.set(`${ns}\u0000${k}`, v);

  const out = [];
  const log = (s = "") => out.push(s);
  log("# Pre-review report for the native Hindi review");
  log("");
  log(
    "Generated by `node scripts/i18n/hindi-review.mjs prep`. It checks the mechanics only (stale rows, coverage, spelling that differs between screens, English words left in Latin letters, punctuation). It says nothing about whether the wording is natural: that is the reviewer's job.",
  );
  log("");

  // 1. sheet coverage and staleness
  const covered = new Set();
  log("## 1. Sheets: are the rows still what the app shows?");
  log("");
  log(
    "`stale` = the Hindi in the sheet differs from the app now (the reviewer would read old text). `gone` = the key no longer exists. Rows of a stale sheet should be regenerated, not reviewed.",
  );
  log("");
  log("| Sheet | Rows | Same as app | Stale | Gone | Filled in by a reviewer |");
  log("|---|---:|---:|---:|---:|---:|");
  const staleDetail = [];
  for (const f of sheetFiles()) {
    const { idx, rows } = readSheet(join(SHEETS, f));
    if (idx.ns < 0 || idx.key < 0 || idx.hi < 0) {
      log(`| ${f} | (no namespace/key/hindi columns) | | | | |`);
      continue;
    }
    let same = 0,
      stale = 0,
      gone = 0,
      filled = 0;
    for (const r of rows) {
      const ns = r[idx.ns];
      const rk = resolveKey(ns, r[idx.key], hi);
      if (idx.verdict >= 0 && (r[idx.verdict] ?? "").trim()) filled++;
      if (!rk) {
        gone++;
        continue;
      }
      covered.add(`${ns}\u0000${rk}`);
      if (norm(hi[ns][rk]) === norm(r[idx.hi] ?? "")) same++;
      else {
        stale++;
        if (staleDetail.length < 40) staleDetail.push({ f, ns, rk });
      }
    }
    log(`| ${f} | ${rows.length} | ${same} | ${stale} | ${gone} | ${filled} |`);
  }
  log("");
  if (staleDetail.length) {
    log("First stale rows (sheet, namespace, key):");
    log("");
    for (const s of staleDetail) log(`- ${s.f}: ${s.ns}.${s.rk}`);
    log("");
  }

  const uncovered = [...live.keys()].filter((k) => !covered.has(k));
  const byNs = {};
  for (const k of uncovered) {
    const ns = k.split("\u0000")[0];
    byNs[ns] = (byNs[ns] ?? 0) + 1;
  }
  log(`## 2. Live Hindi strings that no sheet lists (${uncovered.length} of ${live.size})`);
  log("");
  if (uncovered.length === 0) log("Every live string is in some sheet.");
  else {
    log("| Namespace | Strings missing from every sheet |");
    log("|---|---:|");
    for (const [ns, n] of Object.entries(byNs).sort((a, b) => b[1] - a[1])) log(`| ${ns} | ${n} |`);
  }
  log("");

  // 3. spelling that differs between screens
  const strip = (w) =>
    w
      .normalize("NFD")
      .replace(/[\u093C]/g, "") // nukta
      .replace(/[\u0901\u0902]/g, "\u0902") // chandrabindu = anusvara
      .replace(/\u0940/g, "\u093F") // ii -> i
      .replace(/\u0942/g, "\u0941") // uu -> u
      .replace(/\u0949/g, "\u094B") // candra o -> o
      .replace(/\u0945/g, "\u0947")
      .normalize("NFC");
  const forms = new Map(); // folded -> Map(word -> count)
  const wordRe = /[\u0900-\u097F]+/g;
  for (const v of live.values()) {
    for (const w of v.match(wordRe) ?? []) {
      if (w.length < 3) continue;
      const f = strip(w);
      if (!forms.has(f)) forms.set(f, new Map());
      const m = forms.get(f);
      m.set(w, (m.get(w) ?? 0) + 1);
    }
  }
  const split = [...forms.values()]
    .filter((m) => m.size > 1)
    .map((m) => [...m.entries()].sort((a, b) => b[1] - a[1]))
    .filter((e) => e[1][1] >= 1)
    .sort((a, b) => b.reduce((s, x) => s + x[1], 0) - a.reduce((s, x) => s + x[1], 0));
  log(`## 3. One word, spelt more than one way (${split.length} words)`);
  log("");
  log(
    "Spellings that differ only by nukta, long or short vowel, or chandrabindu versus anusvara. Some pairs are two real words; the reviewer decides which spelling to keep and the others are then unified. Most used first.",
  );
  log("");
  log("| Spellings (count) |");
  log("|---|");
  for (const e of split.slice(0, 80)) log(`| ${e.map(([w, n]) => `${w} (${n})`).join(" · ")} |`);
  log("");

  // 4. Latin words left
  const latin = new Map();
  for (const [k, v] of live) {
    if (k.startsWith("common\u0000brand")) continue;
    const text = v.replace(/\{[^}]*\}/g, " ").replace(/https?:\/\/\S+/g, " ");
    for (const w of text.match(/[A-Za-z][A-Za-z0-9+\-']*/g) ?? []) {
      if (ALLOWED_LATIN.has(w) || KEEP_LATIN.test(w) || w.length < 2) continue;
      if (!latin.has(w)) latin.set(w, { n: 0, at: k.replace("\u0000", ".") });
      latin.get(w).n++;
    }
  }
  log(`## 4. English words left in Latin letters inside Hindi text (${latin.size} words)`);
  log("");
  log(
    "Abbreviations in the glossary are allowed and not listed. Each word below is either a name that should stay (a brand, a unit) or a word that wants a Hindi or Devanagari form.",
  );
  log("");
  log("| Word | Times | First seen at |");
  log("|---|---:|---|");
  for (const [w, { n, at }] of [...latin.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 80))
    log(`| ${w} | ${n} | ${at} |`);
  log("");

  // 5. punctuation and tone
  const slips = [];
  for (const [k, v] of live) {
    const text = v.trim();
    const [ns, key] = k.split("\u0000");
    const name = `${ns}.${key}`;
    const words = text.replace(/\{[^}]*\}/g, "");
    if (
      /[\u0900-\u097F]/.test(words) &&
      /[.!]$/.test(text) &&
      !/[0-9a-zA-Z]\.$/.test(text.slice(-2))
    )
      slips.push([name, "ends with . or ! where Hindi uses ।", text]);
    if (/\b(तुम|तू|तेरा|तेरी|तुम्हारा|तुम्हारी)\b/.test(text))
      slips.push([name, "informal address (use आप)", text]);
    if (/\s[,।]/.test(text)) slips.push([name, "space before comma or danda", text]);
    if (/।।|,,|\.\./.test(text)) slips.push([name, "doubled punctuation", text]);
    if (placeholders(text) !== placeholders(en[ns]?.[key] ?? ""))
      slips.push([name, "placeholders differ from English", text]);
  }
  log(`## 5. Punctuation, tone and placeholders (${slips.length} findings)`);
  log("");
  if (slips.length === 0) log("None.");
  else {
    log("| Where | Finding | Text |");
    log("|---|---|---|");
    for (const [n, why, t] of slips.slice(0, 120))
      log(`| ${n} | ${why} | ${t.replace(/\|/g, "\\|").slice(0, 100)} |`);
    if (slips.length > 120) log(`\n(${slips.length - 120} more not shown.)`);
  }
  log("");

  const text = out.join("\n");
  if (outPath) {
    writeFileSync(outPath, text + "\n");
    console.log(`written ${outPath} (${text.split("\n").length} lines)`);
  } else console.log(text);
  console.error(
    `sheets=${sheetFiles().length} live=${live.size} uncovered=${uncovered.length} spellingGroups=${split.length} latinWords=${latin.size} slips=${slips.length}`,
  );
}

// ---------- apply ----------
function setPath(obj, path, value) {
  const parts = path.split(".");
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!o || typeof o[parts[i]] !== "object") return false;
    o = o[parts[i]];
  }
  if (typeof o[parts.at(-1)] !== "string") return false;
  o[parts.at(-1)] = value;
  return true;
}

function apply(sheetPath, write) {
  if (!existsSync(sheetPath)) throw new Error(`no such file: ${sheetPath}`);
  const hi = loadLocale(HI_DIR);
  const en = loadLocale(EN_DIR);
  const { idx, rows } = readSheet(sheetPath);
  if (idx.ns < 0 || idx.key < 0 || idx.hi < 0 || idx.verdict < 0 || idx.suggestion < 0)
    throw new Error("the sheet needs namespace, key, hindi, verdict and suggestion columns");
  const stats = { ok: 0, changed: 0, empty: 0, stale: 0, refused: 0, unknown: 0, other: 0 };
  const edits = new Map(); // ns -> [{key, value}]
  const notes = [];
  for (const r of rows) {
    const verdict = (r[idx.verdict] ?? "").trim().toLowerCase();
    if (!verdict) {
      stats.empty++;
      continue;
    }
    const ns = r[idx.ns];
    const rk = resolveKey(ns, r[idx.key], hi);
    if (!rk) {
      stats.unknown++;
      notes.push(`gone: ${ns}.${r[idx.key]}`);
      continue;
    }
    if (verdict === "ok") {
      stats.ok++;
      continue;
    }
    if (verdict !== "change") {
      stats.other++;
      notes.push(`unknown verdict "${verdict}": ${ns}.${rk}`);
      continue;
    }
    const sugg = norm(r[idx.suggestion] ?? "");
    if (!sugg) {
      stats.refused++;
      notes.push(`change without a suggestion: ${ns}.${rk}`);
      continue;
    }
    if (norm(hi[ns][rk]) !== norm(r[idx.hi] ?? "")) {
      stats.stale++;
      notes.push(`stale (text changed since the sheet was made): ${ns}.${rk}`);
      continue;
    }
    if (placeholders(sugg) !== placeholders(en[ns]?.[rk] ?? "")) {
      stats.refused++;
      notes.push(`placeholders differ from English: ${ns}.${rk}`);
      continue;
    }
    if (/[\u0900-\u097F]/.test(sugg) === false) {
      stats.refused++;
      notes.push(`suggestion has no Devanagari: ${ns}.${rk}`);
      continue;
    }
    if (!edits.has(ns)) edits.set(ns, []);
    edits.get(ns).push({ key: rk, value: sugg });
    stats.changed++;
  }
  if (write) {
    for (const [ns, list] of edits) {
      const file = join(HI_DIR, `${ns}.json`);
      const json = JSON.parse(readFileSync(file, "utf8"));
      for (const { key, value } of list) {
        // keys are flattened with dots; walk the nested object, keeping a literal key that contains a dot if one exists
        if (!setPath(json, key, value)) notes.push(`could not write ${ns}.${key}`);
      }
      writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
    }
  }
  console.log(write ? "WRITTEN" : "DRY RUN (add --write to change the files)");
  console.log(JSON.stringify(stats));
  for (const n of notes.slice(0, 60)) console.log("  " + n);
  if (notes.length > 60) console.log(`  ... ${notes.length - 60} more`);
  if (write && edits.size)
    console.log("Now run prettier on packages/i18n/locales/hi and the i18n tests.");
}

// ---------- export ----------
const APP_OF = (ns) =>
  /^admin|^moderation$|^wave3AdminCatalog$/.test(ns)
    ? "admin"
    : /^(dashboard|delivery|earnings|finance|fulfilment|notifications|notifyPrefs|onboarding|products|seller\w*|returns|wave3Seller|store)$/.test(
          ns,
        )
      ? "seller"
      : "storefront/shared";

/** One fresh sheet with every live Hindi string that no sheet lists, or that a sheet lists with older text. Same columns as hindi-strings.csv. */
function exportCatchUp(outPath) {
  const hi = loadLocale(HI_DIR);
  const en = loadLocale(EN_DIR);
  const upToDate = new Set();
  const prio = {};
  for (const f of sheetFiles().filter((x) => x !== "hindi-strings-catchup.csv")) {
    const { idx, rows } = readSheet(join(SHEETS, f));
    if (idx.ns < 0 || idx.key < 0 || idx.hi < 0) continue;
    for (const r of rows) {
      const rk = resolveKey(r[idx.ns], r[idx.key], hi);
      if (rk && norm(hi[r[idx.ns]][rk]) === norm(r[idx.hi] ?? ""))
        upToDate.add(`${r[idx.ns]}\u0000${rk}`);
    }
  }
  try {
    const main = readSheet(join(SHEETS, "hindi-strings.csv"));
    const pi = main.head.indexOf("priority");
    for (const r of main.rows) prio[r[main.idx.ns]] ??= r[pi];
  } catch {}
  const q = (v) => '"' + String(v).replace(/"/g, '""') + '"';
  const lines = ["priority,app,namespace,key,english,hindi,reviewer_verdict,reviewer_suggestion"];
  let n = 0;
  const rowsOut = [];
  for (const [ns, flat] of Object.entries(hi)) {
    for (const [k, v] of Object.entries(flat)) {
      if (upToDate.has(`${ns}\u0000${k}`)) continue;
      rowsOut.push([
        prio[ns] ?? (APP_OF(ns) === "storefront/shared" ? "3" : "2"),
        APP_OF(ns),
        ns,
        k,
        en[ns]?.[k] ?? "",
        v,
      ]);
    }
  }
  rowsOut.sort(
    (a, b) => a[0].localeCompare(b[0]) || a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]),
  );
  for (const r of rowsOut) {
    lines.push([r[0], r[1], r[2], q(r[3]), q(r[4]), q(r[5]), "", ""].join(","));
    n++;
  }
  writeFileSync(outPath, "\uFEFF" + lines.join("\r\n") + "\r\n");
  console.log(`written ${outPath}: ${n} rows`);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "prep") {
  const i = args.indexOf("--out");
  prep(i >= 0 ? resolve(args[i + 1]) : null);
} else if (cmd === "export") {
  const i = args.indexOf("--out");
  exportCatchUp(resolve(i >= 0 ? args[i + 1] : join(SHEETS, "hindi-strings-catchup.csv")));
} else if (cmd === "apply" && args[0]) {
  apply(resolve(args[0]), args.includes("--write"));
} else {
  console.error(
    "usage: hindi-review.mjs prep [--out file] | export [--out file] | apply <sheet.csv> [--write]",
  );
  process.exit(2);
}
