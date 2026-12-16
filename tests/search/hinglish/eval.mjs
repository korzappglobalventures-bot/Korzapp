#!/usr/bin/env node
// Hinglish relevance eval for api.search_products (no dependencies, no database access of its own).
// The golden set in ../golden-queries.json runs on 9 demo products, so it is saturated (MRR 1.0). This set runs on the 30,000-product
// synthetic catalogue (supabase/seed/dev_search_load.sql), where each query has many near misses, and is judged from product titles.
//
//   node tests/search/hinglish/eval.mjs --print-sql  > run.sql    # the judge statement (needs the corpus already loaded and indexed)
//   node tests/search/hinglish/eval.mjs --full-sql   > full.sql    # begin; seed; index; judge; ROLLBACK  (for psql, DEV database only)
//   psql "$DATABASE_URL" -X -A -t -q -f full.sql -o results.json
//   node tests/search/hinglish/eval.mjs --results results.json [--min-ndcg x] [--worst 25] [--json out.json] [--quiet]
//
// Result file: { "results": [{ "q", "items": [{ "slug", "title", "category" }] }], "corpus": [[ "<title>", "<category slug>" ], ...] }
// (the output of the judge statement; UTF-8, UTF-16 and BOM files are accepted). Exit codes: 0 ok, 1 threshold not met, 2 usage/input error.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, evaluateRun, grade } from "./judge.mjs";

const here = dirname(fileURLToPath(import.meta.url));

export function loadSpec(path = resolve(here, "queries.json")) {
  const spec = JSON.parse(readText(path));
  const compiled = compile(spec); // throws on a bad list
  const seen = new Set();
  for (const q of spec.queries) {
    if (typeof q.q !== "string" || !compiled.concepts.has(q.concept))
      throw new Error(`bad query entry: ${JSON.stringify(q)}`);
    for (const m of q.mods ?? [])
      if (!compiled.modifiers.has(m)) throw new Error(`unknown modifier ${m} in ${q.q}`);
    if (seen.has(q.q)) throw new Error(`duplicate query: ${q.q}`);
    seen.add(q.q);
  }
  return spec;
}

function readText(path) {
  const buf = readFileSync(path === "-" ? 0 : path);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  const s = buf.toString("utf8");
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

const lit = (s) => `'${s.replaceAll("'", "''")}'`;

/** The one statement that runs every query and dumps the searchable corpus (title and category slug). */
export function buildJudgeSql(spec) {
  const rows = spec.queries.map((g, i) => `(${i + 1}, ${lit(g.q)})`).join(",\n  ");
  return (
    "select jsonb_build_object(\n" +
    "  'results', (select jsonb_agg(jsonb_build_object('q', q, 'items', coalesce((\n" +
    "      select jsonb_agg(jsonb_build_object('slug', i->>'slug', 'title', i->>'title', 'category', i#>>'{category,slug}') order by o)\n" +
    "        from jsonb_array_elements(api.search_products(q)->'items') with ordinality t(i, o)), '[]'::jsonb)) order by ord)\n" +
    `    from (values\n  ${rows}\n  ) v(ord, q)),\n` +
    "  'corpus', (select jsonb_agg(jsonb_build_array(d.title_en, c.slug)) from search.product_doc d join catalog.category c on c.id = d.category_id)\n" +
    ");\n"
  );
}

/** A psql script: load the synthetic catalogue, index it, judge, and ROLLBACK so nothing persists. DEV database only. */
export function buildFullSql(spec) {
  return (
    "-- Run with psql from the repository root, DEV database only. Everything is rolled back at the end.\n" +
    "begin;\n" +
    "\\i supabase/seed/dev_search_load.sql\n" +
    "select search.rebuild_all();\n" +
    "select search.refresh_suggestions();\n" +
    "analyze search.product_doc;\n" +
    "analyze search.suggestion;\n" +
    buildJudgeSql(spec) +
    "rollback;\n"
  );
}

export function parseRun(text) {
  const doc = JSON.parse(text.trim());
  if (!doc || !Array.isArray(doc.results) || !Array.isArray(doc.corpus))
    throw new Error("results file needs { results: [...], corpus: [...] }");
  return {
    results: doc.results,
    corpus: doc.corpus.map(([title, category]) => ({ title, category })),
  };
}

const pct = (x) => (x * 100).toFixed(1).padStart(5) + "%";
const line = (label, s) =>
  `${label.padEnd(12)} n=${String(s.n).padStart(3)}  NDCG ${s.ndcg.toFixed(3)}  MRR ${s.mrr.toFixed(3)}  P@10 ${pct(s.precision)}  top1 ${pct(s.atOne)}  zero ${pct(s.zero)}`;

function main(argv) {
  const opts = { worst: 20, k: 10, flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (["--results", "--min-ndcg", "--worst", "--json", "--k", "--spec"].includes(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opts[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    } else if (["--print-sql", "--full-sql", "--quiet"].includes(a)) opts.flags.add(a);
    else throw new Error(`unknown argument: ${a}`);
  }
  const spec = loadSpec(opts.spec);
  if (opts.flags.has("--print-sql")) return void process.stdout.write(buildJudgeSql(spec));
  if (opts.flags.has("--full-sql")) return void process.stdout.write(buildFullSql(spec));
  if (!opts.results)
    throw new Error("--results <file|-> is required (or --print-sql / --full-sql)");
  const k = Number(opts.k);
  const run = parseRun(readText(opts.results));
  const report = evaluateRun(spec, run.results, run.corpus, k);
  console.log(
    `corpus: ${run.corpus.length} products   queries judged: ${report.overall.n}   not answerable in this corpus: ${report.unjudgeable.length}`,
  );
  console.log(line("overall", report.overall));
  console.log("-- by language");
  for (const [l, s] of Object.entries(report.byLang)) console.log(line(l, s));
  console.log("-- by kind");
  for (const [l, s] of Object.entries(report.byKind)) console.log(line(l, s));
  if (!opts.flags.has("--quiet")) {
    const worst = [...report.rows]
      .sort((a, b) => a.ndcg - b.ndcg || a.q.localeCompare(b.q))
      .filter((r) => r.ndcg < 0.6)
      .slice(0, Number(opts.worst));
    console.log(`-- ${worst.length} worst queries (NDCG < 0.60), top 3 titles returned`);
    for (const r of worst) {
      console.log(
        `[${r.lang}/${r.kind}] ${JSON.stringify(r.q)} ndcg=${r.ndcg.toFixed(2)} returned=${r.returned} relevant(3/2/1)=${r.n[3]}/${r.n[2]}/${r.n[1]} grades=[${r.grades.join("")}]`,
      );
      console.log(`      ${r.titles.length ? r.titles.join(" | ") : "-"}`);
    }
  }
  if (report.missing.length) console.log(`WARN no result recorded: ${report.missing.join(", ")}`);
  if (report.unjudgeable.length)
    console.log(`note: nothing in the corpus answers: ${report.unjudgeable.join(", ")}`);
  if (opts.json) {
    import("node:fs").then(({ writeFileSync }) =>
      writeFileSync(
        opts.json,
        JSON.stringify(
          {
            overall: report.overall,
            byLang: report.byLang,
            byKind: report.byKind,
            rows: report.rows,
          },
          null,
          1,
        ),
      ),
    );
  }
  if (opts.minNdcg !== undefined && report.overall.ndcg < Number(opts.minNdcg)) {
    console.error(`FAIL: NDCG@${k} ${report.overall.ndcg.toFixed(4)} < --min-ndcg ${opts.minNdcg}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2)) ?? 0;
  } catch (err) {
    console.error(`eval.mjs: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 2;
  }
}
export { grade };
