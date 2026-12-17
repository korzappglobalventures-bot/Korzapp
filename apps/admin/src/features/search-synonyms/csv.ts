import type { Synonym } from "./schema";
import { checkForm, parseEquivalents } from "./model";

/** A small RFC 4180 reader: quoted fields, doubled quotes, line breaks inside quotes, CRLF, a leading BOM. Blank lines are dropped. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

/** A spreadsheet runs a cell that starts with = + - @ as a formula, so the export marks such a cell as text. */
const FORMULA = /^[=+\-@]/;
export function csvField(value: string): string {
  const safe = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
const unmark = (v: string) => (v.startsWith("'") && FORMULA.test(v.slice(1)) ? v.slice(1) : v);

export const SHEET_HEADER = ["term", "equivalents", "language", "checked", "verdict", "suggestion"];
export const MAX_SHEET_BYTES = 1_000_000;
export const MAX_SHEET_ROWS = 2000;

export function buildSheet(rows: readonly Synonym[]): string {
  const lines = [SHEET_HEADER.join(",")];
  for (const r of rows) {
    lines.push(
      [r.term, r.equivalents.join(" | "), r.locale, r.reviewed ? "yes" : "no", "", ""]
        .map(csvField)
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export type Verdict = "none" | "ok" | "change" | "remove" | "add";
const VERDICTS: Record<string, Verdict> = {
  "": "none",
  ok: "ok",
  yes: "ok",
  y: "ok",
  correct: "ok",
  right: "ok",
  good: "ok",
  "✓": "ok",
  change: "change",
  edit: "change",
  fix: "change",
  wrong: "change",
  remove: "remove",
  delete: "remove",
  drop: "remove",
  add: "add",
  new: "add",
};

export type PlanAction = "skip" | "check" | "change" | "remove" | "add" | "error";
export type PlanErrorKey =
  | "unknownVerdict"
  | "unknownLanguage"
  | "notFound"
  | "noSuggestion"
  | "duplicateRow"
  | "termEmpty"
  | "termLong"
  | "termWords"
  | "noEquivalents"
  | "tooMany"
  | "wordLong";
export type PlanItem = {
  line: number;
  term: string;
  locale: "hi" | "en";
  action: PlanAction;
  error?: PlanErrorKey;
  existing?: Synonym | undefined;
  equivalents?: string[];
};
export type SheetPlan =
  | { ok: false; error: "empty" | "noHeader" | "tooBig" | "tooManyRows" }
  | { ok: true; items: PlanItem[] };

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const x = new Set(a.map((w) => w.toLowerCase()));
  const y = new Set(b.map((w) => w.toLowerCase()));
  return x.size === y.size && [...x].every((w) => y.has(w));
};
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Reads a reviewed sheet against the current words. Pure: nothing is changed until the staff member confirms the plan. */
export function planSheet(text: string, existing: readonly Synonym[]): SheetPlan {
  if (text.length > MAX_SHEET_BYTES) return { ok: false, error: "tooBig" };
  const rows = parseCsv(text);
  if (rows.length === 0) return { ok: false, error: "empty" };
  const head = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  const iTerm = col("term");
  if (iTerm < 0) return { ok: false, error: "noHeader" };
  const iEq = col("equivalents");
  const iLang = col("language");
  const iVerdict = col("verdict");
  const iSug = col("suggestion");
  if (iVerdict < 0) return { ok: false, error: "noHeader" };
  const body = rows.slice(1);
  if (body.length > MAX_SHEET_ROWS) return { ok: false, error: "tooManyRows" };

  const byKey = new Map(existing.map((r) => [`${r.locale}|${norm(r.term)}`, r]));
  const seen = new Set<string>();
  const items: PlanItem[] = [];
  body.forEach((cells, n) => {
    const get = (i: number) => (i < 0 ? "" : unmark((cells[i] ?? "").trim()));
    const term = get(iTerm).replace(/\s+/g, " ");
    const langRaw = get(iLang).toLowerCase();
    const base = { line: n + 2, term };
    if (langRaw !== "" && langRaw !== "hi" && langRaw !== "en")
      return items.push({ ...base, locale: "hi", action: "error", error: "unknownLanguage" });
    const locale = (langRaw || "hi") as "hi" | "en";
    const verdict = VERDICTS[get(iVerdict).toLowerCase()];
    if (verdict === undefined)
      return items.push({ ...base, locale, action: "error", error: "unknownVerdict" });
    if (verdict === "none") return items.push({ ...base, locale, action: "skip" });

    const key = `${locale}|${norm(term)}`;
    if (seen.has(key))
      return items.push({ ...base, locale, action: "error", error: "duplicateRow" });
    seen.add(key);
    const row = byKey.get(key);
    const fail = (error: PlanErrorKey) =>
      items.push({ ...base, locale, action: "error", error, existing: row });
    const fit = (words: string[]) => {
      const c = checkForm(term, words);
      return c === "ok" ? null : c;
    };

    if (verdict === "add") {
      if (row) return fail("duplicateRow");
      const words = parseEquivalents(get(iSug) || get(iEq));
      const bad = fit(words);
      if (bad) return fail(bad);
      return items.push({ ...base, locale, action: "add", equivalents: words });
    }
    if (!row) return fail("notFound");
    if (verdict === "ok") {
      return items.push({
        ...base,
        locale,
        existing: row,
        action: row.reviewed ? "skip" : "check",
      });
    }
    if (verdict === "remove")
      return items.push({ ...base, locale, existing: row, action: "remove" });
    // change
    const words = parseEquivalents(get(iSug));
    if (words.length === 0) return fail("noSuggestion");
    const bad = fit(words);
    if (bad) return fail(bad);
    if (sameSet(words, row.equivalents))
      return items.push({
        ...base,
        locale,
        existing: row,
        action: row.reviewed ? "skip" : "check",
      });
    return items.push({ ...base, locale, existing: row, action: "change", equivalents: words });
  });
  return { ok: true, items };
}

export function countPlan(items: readonly PlanItem[]): Record<PlanAction, number> {
  const c: Record<PlanAction, number> = {
    skip: 0,
    check: 0,
    change: 0,
    remove: 0,
    add: 0,
    error: 0,
  };
  for (const i of items) c[i.action]++;
  return c;
}
