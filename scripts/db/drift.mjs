// Schema drift report. Read-only on every database it touches.
//
//   DATABASE_URL=<db> node scripts/db/drift.mjs dump <out.json>       fingerprint of one database
//   node scripts/db/drift.mjs compare <fresh.json> <other.json>       differences, grouped and classified
//
// "fresh" = a database built only from supabase/migrations in numeric order (CI: `supabase start`, then dump
// as an artifact; locally: the same). "other" = hosted dev. Exit 0 when nothing needs attention, 1 when there
// are differences (CI runs it non-blocking: `continue-on-error: true`). Needs the `pg` package, like migration-status.mjs.
//
// What is fingerprinted (hashes, never data): function definitions, policies, grants on functions and tables,
// triggers, columns, constraints, indexes, storage buckets, and the KEYS of platform.config_value rows (values are
// business data and legitimately differ between databases).
// Not fingerprinted: Supabase-owned schemas, objects owned by extensions, cron.job rows, row data other than the above.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const md5 = (s) => createHash("md5").update(s).digest("hex");
// normalise whitespace so a re-indented but identical body is not reported
const norm = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();

const SKIP_SCHEMAS = `('pg_catalog','information_schema','auth','extensions','realtime','vault','graphql','graphql_public','pgsodium','pgsodium_masks','net','pgbouncer','cron','_realtime','_analytics','supabase_functions','supabase_migrations','pgmq','partman','tiger','tiger_data','topology')`;
const appSchema = `n.nspname not in ${SKIP_SCHEMAS} and n.nspname not like 'pg\\_%' and n.nspname not like 'supabase\\_%'`;

const QUERIES = {
  // functions in app schemas (storage helper functions of Supabase are skipped: schema storage is handled below)
  function: `select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as k, pg_get_functiondef(p.oid) as v
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where ${appSchema} and n.nspname <> 'storage'
      and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`,
  function_grant: `select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' as k,
      coalesce((select string_agg(x, ',' order by x) from (select coalesce(nullif(a.grantee,0)::regrole::text,'public')||':'||a.privilege_type as x from aclexplode(p.proacl) a) s),'default') as v
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where ${appSchema} and n.nspname <> 'storage' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`,
  table_grant: `select n.nspname||'.'||c.relname as k,
      coalesce((select string_agg(x, ',' order by x) from (select coalesce(nullif(a.grantee,0)::regrole::text,'public')||':'||a.privilege_type as x from aclexplode(c.relacl) a) s),'default') as v
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where ${appSchema} and n.nspname <> 'storage' and c.relkind in ('r','p','v','m','S') and not c.relispartition`,
  column: `select n.nspname||'.'||c.relname||'.'||a.attname as k,
      format_type(a.atttypid,a.atttypmod)||' null='||(not a.attnotnull)||' default='||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as v
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
    left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where ${appSchema} and n.nspname <> 'storage' and c.relkind in ('r','p','v','m') and not c.relispartition and a.attnum>0 and not a.attisdropped`,
  constraint: `select n.nspname||'.'||c.relname||'.'||k.conname as k, pg_get_constraintdef(k.oid) as v
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
    where ${appSchema} and n.nspname <> 'storage' and not c.relispartition`,
  index: `select schemaname||'.'||tablename||'.'||indexname as k, indexdef as v from pg_indexes
    where not exists (select 1 from pg_class pc where pc.oid = (quote_ident(schemaname)||'.'||quote_ident(tablename))::regclass and pc.relispartition) and schemaname not in ${SKIP_SCHEMAS} and schemaname not like 'pg\\_%' and schemaname not like 'supabase\\_%' and schemaname <> 'storage'`,
  trigger: `select n.nspname||'.'||c.relname||'.'||t.tgname as k, pg_get_triggerdef(t.oid) as v
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
    where not t.tgisinternal and not c.relispartition and ${appSchema} and n.nspname <> 'storage'`,
  // policies in app schemas AND on storage.objects (the buckets' rules)
  policy: `select schemaname||'.'||tablename||'|'||policyname as k, cmd||' roles='||roles::text||' using='||coalesce(qual,'')||' check='||coalesce(with_check,'') as v
    from pg_policies where schemaname not in ('pg_catalog','information_schema','auth','extensions','realtime','vault','graphql','graphql_public','cron','supabase_migrations')
      and (schemaname <> 'storage' or tablename = 'objects')`,
  bucket: `select id as k, 'public='||public||' limit='||coalesce(file_size_limit::text,'')||' mime='||coalesce(allowed_mime_types::text,'') as v from storage.buckets`,
  config_key: `select key||'|'||scope as k, 'present' as v from platform.config_value where approved_by is not null`,
};

async function connect() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pg = createRequire(join(root, "apps", "worker", "package.json"))("pg");
  const local = url.includes("localhost") || url.includes("127.0.0.1");
  const c = new pg.Client({
    connectionString: url,
    ssl: local ? false : { rejectUnauthorized: false },
  });
  await c.connect();
  return c;
}

// Fingerprint through an already connected pg client. Runs in a read-only transaction that is rolled back.
export async function fingerprint(c) {
  const out = {};
  await c.query("begin read only");
  try {
    for (const [kind, sql] of Object.entries(QUERIES)) {
      const { rows } = await c.query(sql);
      out[kind] = Object.fromEntries(rows.map((r) => [r.k, md5(norm(r.v))]));
    }
  } finally {
    await c.query("rollback");
  }
  return out;
}

async function dump(outFile) {
  const c = await connect();
  let out;
  try {
    out = await fingerprint(c);
  } finally {
    await c.end();
  }
  writeFileSync(outFile, JSON.stringify(out));
  console.log(
    `fingerprint written: ${Object.entries(out)
      .map(([k, v]) => `${Object.keys(v).length} ${k}`)
      .join(", ")}`,
  );
}

// "only_fresh" = the repo builds it and the other database lacks it (a migration not applied, or applied from other text);
// "only_other" = the other database has it and the repo does not (applied by hand, or a file not pushed yet);
// "differs" = both have it with different text.
function compare(freshFile, otherFile) {
  const a = JSON.parse(readFileSync(freshFile, "utf8"));
  const b = JSON.parse(readFileSync(otherFile, "utf8"));
  let total = 0;
  for (const kind of Object.keys(QUERIES)) {
    const fa = a[kind] ?? {};
    const fb = b[kind] ?? {};
    const lines = [];
    for (const k of Object.keys(fa).sort()) {
      if (!(k in fb)) lines.push(`  only_fresh  ${k}`);
      else if (fa[k] !== fb[k]) lines.push(`  differs     ${k}`);
    }
    for (const k of Object.keys(fb).sort()) if (!(k in fa)) lines.push(`  only_other  ${k}`);
    if (lines.length) {
      console.log(`\n[${kind}] ${lines.length} difference(s)`);
      console.log(lines.join("\n"));
      total += lines.length;
    }
  }
  console.log(
    total
      ? `\n${total} difference(s). Classify each: harmless (comment/format only), needs a corrective migration, or a decision.`
      : "\nno differences",
  );
  process.exit(total ? 1 : 0);
}

if (
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/").split("/").at(-1))
) {
  const [mode, x, y] = process.argv.slice(2);
  if (mode === "dump" && x) await dump(x);
  else if (mode === "compare" && x && y) compare(x, y);
  else {
    console.error(
      "usage: drift.mjs dump <out.json>   |   drift.mjs compare <fresh.json> <other.json>",
    );
    process.exit(2);
  }
}
