// Read-only: compare supabase/migrations/*.sql (this checkout) with supabase_migrations.schema_migrations
// on the database named by DATABASE_URL. Matches by version AND name. Never writes.
//
//   DATABASE_URL=postgres://... node scripts/db/migration-status.mjs [--json] [--files-only]
//   node scripts/db/migration-status.mjs            (no DATABASE_URL: see "Connection" below)
//
// Connection: DATABASE_URL when it is set. Otherwise the same loader the gitignored scratch runners use
// (apps/worker/_dbcommon.mjs, which reads apps/worker/.env), looked up in this checkout first and then in the main
// checkout of the same repository (so it works from a worktree, which has no .env). If that file does not exist (CI), the
// script stops with exit 2 and asks for DATABASE_URL or --files-only. The script never prints a connection string or
// any environment value.
//
// Exit codes: 0 in sync, 1 differences found, 2 could not run.
// --files-only skips the database and only checks the repo files (duplicate numbers, naming, gaps in the
// numbering are reported, not failed: DBSCHEMA 26 reserves some numbers).
//
// Needs the `pg` package: run it from apps/worker (`pnpm --filter worker exec node ../../scripts/db/migration-status.mjs`)
// or with NODE_PATH pointing at apps/worker/node_modules.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = join(import.meta.dirname, "..", "..");
const dir = join(root, "supabase", "migrations");
const json = process.argv.includes("--json");
const filesOnly = process.argv.includes("--files-only");

export function listRepo(migrationsDir = dir) {
  const rows = [];
  const problems = [];
  for (const f of readdirSync(migrationsDir)
    .filter((x) => x.endsWith(".sql"))
    .sort()) {
    const m = /^(\d{4})_([a-z0-9_]+)\.sql$/.exec(f);
    if (!m) {
      problems.push(`file name does not match NNNN_snake_case.sql: ${f}`);
      continue;
    }
    rows.push({ version: m[1], name: m[2], file: f });
  }
  const seen = new Map();
  for (const r of rows) {
    if (seen.has(r.version))
      problems.push(
        `duplicate migration number ${r.version}: ${seen.get(r.version)} and ${r.file}`,
      );
    else seen.set(r.version, r.file);
  }
  return { rows, problems };
}

/** Where the gitignored loader may be: this checkout, then the main checkout (the parent of the shared .git directory). */
export function loaderCandidates(repoRoot, gitCommonDir) {
  const rel = join("apps", "worker", "_dbcommon.mjs");
  const out = [join(repoRoot, rel)];
  if (gitCommonDir) {
    const common = isAbsolute(gitCommonDir) ? gitCommonDir : resolve(repoRoot, gitCommonDir);
    out.push(join(dirname(common), rel));
  }
  return [...new Set(out)];
}

export function findLoader(repoRoot, gitCommonDir, exists = existsSync) {
  return loaderCandidates(repoRoot, gitCommonDir).find((f) => exists(f)) ?? null;
}

function gitCommonDirOf(repoRoot) {
  try {
    return execFileSync("git", ["rev-parse", "--git-common-dir"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

export function compare(repoRows, recorded) {
  const repo = new Map(repoRows.map((r) => [r.version, r]));
  const rec = new Map(recorded.map((r) => [r.version, r]));
  const out = [];
  for (const v of [...new Set([...repo.keys(), ...rec.keys()])].sort()) {
    const a = repo.get(v);
    const b = rec.get(v);
    let state;
    if (a && b) state = a.name === b.name ? "ok" : "NAME_MISMATCH";
    else if (a) state = "NOT_RECORDED";
    else state = "NO_REPO_FILE";
    out.push({ version: v, repo: a?.name ?? null, recorded: b?.name ?? null, state });
  }
  const maxRecorded =
    recorded
      .map((r) => r.version)
      .sort()
      .at(-1) ?? "";
  for (const o of out)
    if (o.state === "NOT_RECORDED" && o.version < maxRecorded)
      o.state = "NOT_RECORDED_OUT_OF_ORDER";
  return out;
}

const isMain =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/").split("/").at(-1));
if (isMain) {
  const { rows, problems } = listRepo();
  let diffs = [];
  if (!filesOnly) {
    const url = process.env.DATABASE_URL;
    let client;
    if (url) {
      const require = createRequire(join(root, "apps", "worker", "package.json"));
      const pg = require("pg");
      client = new pg.Client({
        connectionString: url,
        ssl:
          url.includes("localhost") || url.includes("127.0.0.1")
            ? false
            : { rejectUnauthorized: false },
      });
    } else {
      const loader = findLoader(root, gitCommonDirOf(root));
      if (!loader) {
        console.error(
          "DATABASE_URL is not set and apps/worker/_dbcommon.mjs was not found (use --files-only to check the repo files alone).",
        );
        process.exit(2);
      }
      try {
        const { connect } = await import(pathToFileURL(loader).href);
        client = await connect();
      } catch (e) {
        console.error(`could not connect through the scratch-runner loader: ${e.code ?? "error"}`);
        process.exit(2);
      }
    }
    try {
      if (url) await client.connect();
      const { rows: recorded } = await client.query(
        "select version, name from supabase_migrations.schema_migrations order by version",
      );
      diffs = compare(rows, recorded).filter((r) => r.state !== "ok");
    } catch (e) {
      console.error(`could not read schema_migrations: ${e.code ?? "error"}`);
      process.exit(2);
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  if (json) console.log(JSON.stringify({ problems, diffs }, null, 2));
  else {
    for (const p of problems) console.log(`PROBLEM  ${p}`);
    for (const d of diffs)
      console.log(
        `${d.state.padEnd(27)} ${d.version}  repo=${d.repo ?? "-"}  recorded=${d.recorded ?? "-"}`,
      );
    if (!problems.length && !diffs.length)
      console.log(
        filesOnly
          ? "repo migration files: OK"
          : "migrations: repo and database agree on version and name",
      );
  }
  process.exit(problems.length || diffs.length ? 1 : 0);
}
