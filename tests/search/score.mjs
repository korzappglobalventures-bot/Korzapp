#!/usr/bin/env node
// Golden-query scorer for api.search_products (no dependencies, no database access).
//
// Two steps, so the scorer never needs a connection string or a driver:
//   1. Print the SQL that runs every golden query and pipe it to psql (dev database), saving the JSON:
//        node tests/search/score.mjs --print-sql > tests/search/_run.sql
//        psql "$DATABASE_URL" -X -A -t -f tests/search/_run.sql -o tests/search/_results.json
//      (use -o rather than a shell redirect on Windows PowerShell, which writes UTF-16; this script also
//       accepts UTF-16/BOM files, so either works). The SQL is one statement:
//        select jsonb_agg(jsonb_build_object('q', q, 'result', api.search_products(q)) order by ord)
//          from (values (1, 'blue pottery vase'), ...) v(ord, q);
//   2. Score the saved JSON:
//        node tests/search/score.mjs --results tests/search/_results.json --min-mrr 0.8 --min-ndcg 0.8
//
// Result file format: [{ "q": "...", "result": { "items": [{ "slug": "<listing slug>", ... }] } }]
// (a bare { "q", "slugs": [...] } is also accepted). `--results -` reads stdin.
//
// Metrics (k = 10 by default): MRR (first returned slug with grade >= 1), NDCG@k with gain 2^grade - 1,
// zero-result rate over ALL queries, and a list of expected-zero queries that returned results.
// Queries with expected = [] are excluded from MRR/NDCG.
//
// Flags: --golden <file> --results <file|-> --print-sql --k <n> --min-mrr <x> --min-ndcg <x> --strict-zero --quiet
// Exit codes: 0 ok, 1 threshold not met (or --strict-zero and an expected-zero query returned results), 2 usage/input error.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate } from "./metrics.mjs";

const here = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { golden: resolve(here, "golden-queries.json"), k: 10, flags: new Set() };
  const valued = new Set(["--golden", "--results", "--k", "--min-mrr", "--min-ndcg"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (valued.has(a)) {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      opts[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
    } else if (["--print-sql", "--strict-zero", "--quiet"].includes(a)) {
      opts.flags.add(a);
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  opts.k = Number(opts.k);
  if (!Number.isInteger(opts.k) || opts.k < 1) throw new Error("--k must be a positive integer");
  for (const key of ["minMrr", "minNdcg"]) {
    if (opts[key] !== undefined) {
      opts[key] = Number(opts[key]);
      if (!Number.isFinite(opts[key]))
        throw new Error(`--${key === "minMrr" ? "min-mrr" : "min-ndcg"} must be a number`);
    }
  }
  return opts;
}

/** Read a file (or stdin for "-") as text, tolerating a UTF-8 BOM or UTF-16 LE (PowerShell redirects). */
function readText(path) {
  const buf = readFileSync(path === "-" ? 0 : path);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  const s = buf.toString("utf8");
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

export function loadGolden(path) {
  const golden = JSON.parse(readText(path));
  if (!Array.isArray(golden)) throw new Error("golden file must be a JSON array");
  const seen = new Set();
  for (const g of golden) {
    if (typeof g.q !== "string" || !Array.isArray(g.expected))
      throw new Error(`bad golden entry: ${JSON.stringify(g)}`);
    if (seen.has(g.q)) throw new Error(`duplicate golden query: ${g.q}`);
    seen.add(g.q);
  }
  return golden;
}

export function buildSql(golden) {
  const lit = (s) => `'${s.replaceAll("'", "''")}'`;
  const rows = golden.map((g, i) => `(${i + 1}, ${lit(g.q)})`).join(",\n  ");
  return (
    "select jsonb_agg(jsonb_build_object('q', q, 'result', api.search_products(q)) order by ord)\n" +
    `from (values\n  ${rows}\n) v(ord, q);\n`
  );
}

export function parseResults(text) {
  const rows = JSON.parse(text.trim());
  if (!Array.isArray(rows)) throw new Error("results must be a JSON array");
  const runs = new Map();
  for (const row of rows) {
    const items = row.slugs ?? row.result?.items?.map((it) => it.slug);
    if (!Array.isArray(items))
      throw new Error(`no items/slugs for query: ${JSON.stringify(row.q)}`);
    runs.set(
      row.q,
      items.filter((s) => typeof s === "string"),
    );
  }
  return runs;
}

const pct = (x) => (x * 100).toFixed(1) + "%";

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
    const golden = loadGolden(opts.golden);
    if (opts.flags.has("--print-sql")) {
      process.stdout.write(buildSql(golden));
      return 0;
    }
    if (!opts.results) throw new Error("--results <file|-> is required (or use --print-sql)");
    const report = evaluate(golden, parseResults(readText(opts.results)), opts.k);

    if (!opts.flags.has("--quiet")) {
      for (const r of report.perQuery) {
        const tag = r.missing
          ? "NO RESULT RECORDED"
          : r.expectedZero
            ? "expect-zero"
            : `rr=${r.rr.toFixed(2)} ndcg=${r.ndcg.toFixed(2)}`;
        console.log(`[${r.lang}] ${JSON.stringify(r.q)}  ${tag}  (${r.returnedCount} results)`);
        console.log(`    top${opts.k}: ${r.top.length ? r.top.join(", ") : "-"}`);
      }
      console.log("");
    }
    console.log(
      `queries: ${report.perQuery.length}  scored: ${report.perQuery.filter((r) => !r.expectedZero).length}`,
    );
    console.log(`MRR@${opts.k}:  ${report.mrr.toFixed(4)}`);
    console.log(`NDCG@${opts.k}: ${report.ndcg.toFixed(4)}`);
    for (const [lang, m] of Object.entries(report.byLang)) {
      console.log(
        `  ${lang.padEnd(9)} n=${String(m.n).padStart(2)}  MRR ${m.mrr.toFixed(3)}  NDCG ${m.ndcg.toFixed(3)}`,
      );
    }
    console.log(`zero-result rate (all queries): ${pct(report.zeroResultRate)}`);
    if (report.unexpectedZero.length) {
      console.log(
        `WARN expected results but got none: ${report.unexpectedZero.map((r) => JSON.stringify(r.q)).join(", ")}`,
      );
    }
    if (report.unexpectedResults.length) {
      console.log(
        `FLAG expected-zero queries that returned results: ${report.unexpectedResults.map((r) => `${JSON.stringify(r.q)} -> ${r.top.slice(0, 3).join(", ")}`).join("; ")}`,
      );
    }
    if (report.missing.length)
      console.log(
        `WARN queries with no recorded result: ${report.missing.map((q) => JSON.stringify(q)).join(", ")}`,
      );

    let failed = false;
    if (opts.minMrr !== undefined && report.mrr < opts.minMrr) {
      console.error(`FAIL: MRR ${report.mrr.toFixed(4)} < --min-mrr ${opts.minMrr}`);
      failed = true;
    }
    if (opts.minNdcg !== undefined && report.ndcg < opts.minNdcg) {
      console.error(`FAIL: NDCG@${opts.k} ${report.ndcg.toFixed(4)} < --min-ndcg ${opts.minNdcg}`);
      failed = true;
    }
    if (opts.flags.has("--strict-zero") && report.unexpectedResults.length) {
      console.error("FAIL: --strict-zero and an expected-zero query returned results");
      failed = true;
    }
    return failed ? 1 : 0;
  } catch (err) {
    console.error(`score.mjs: ${err instanceof Error ? err.message : err}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
