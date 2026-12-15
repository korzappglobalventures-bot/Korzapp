# scripts/db

Read-only tools for the migration history of the hosted database. None of them writes to any database.

| Script | What it does |
|---|---|
| `migration-status.mjs` | Repo files in `supabase/migrations/` against `supabase_migrations.schema_migrations`, by version AND name. States: `NAME_MISMATCH`, `NOT_RECORDED`, `NOT_RECORDED_OUT_OF_ORDER`, `NO_REPO_FILE`. Exit 1 on any. `--files-only` checks the repo files alone. |
| `drift.mjs dump out.json` | Fingerprint (md5 per object) of the database in `DATABASE_URL`: functions, function and table grants, columns, constraints, indexes, triggers, policies (incl. `storage.objects`), buckets, approved config keys. Runs in a read-only transaction. Partition children and Supabase-owned schemas are skipped. |
| `drift.mjs compare fresh.json other.json` | Differences as `only_fresh` (repo builds it, the other database lacks it), `only_other` (applied by hand or file not pushed), `differs` (same name, different text). Whitespace is ignored; comments are not. |

Run from a checkout that has `apps/worker/node_modules` (they load `pg` from there; in another checkout set `NODE_PATH` to that folder):

```
DATABASE_URL=<hosted dev> node scripts/db/migration-status.mjs
# or, with no DATABASE_URL, through the same gitignored loader the scratch runners use
# (apps/worker/_dbcommon.mjs: this checkout first, then the main checkout, so it works from a worktree):
node scripts/db/migration-status.mjs
# repo files only (what CI runs; needs no database):
node scripts/db/migration-status.mjs --files-only
node --test scripts/db/migration-status.test.mjs   # loader lookup test
DATABASE_URL=<hosted dev> node scripts/db/drift.mjs dump dev.json
node scripts/db/drift.mjs compare fresh-schema.json dev.json
```

`fresh-schema.json` is the artifact `fresh-schema-fingerprint` of the CI job "Migrations on a fresh DB + pgTAP" (built only from the migration files). Locally: `supabase start`, then `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres node scripts/db/drift.mjs dump fresh.json`, then `supabase stop`.

Classify every difference: harmless (comment or format only), needs a corrective migration (new file, never edit a pushed one), or needs the owner's decision. The report is non-blocking in CI on purpose: hosted dev legitimately runs ahead of main while a chat is mid-flight. Make it blocking only after it has been quiet.

The CI step `scripts/checks/migration-numbers.mjs` is blocking and needs no database.
