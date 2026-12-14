// Blocking CI check (no database needed):
//   1. supabase/migrations: every file is NNNN_snake_case.sql and no number is used twice;
//   2. docs/DBSCHEMA.md: no `| C-nn |` row of 29.1 appears twice.
// Both collisions happened when several chats numbered work at the same time (C-96/C-103, 0069, 0083, 0100).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listRepo } from "../db/migration-status.mjs";

const root = join(import.meta.dirname, "..", "..");
const errors = [];

errors.push(...listRepo().problems);

const seen = new Map();
readFileSync(join(root, "docs", "DBSCHEMA.md"), "utf8")
  .split("\n")
  .forEach((line, i) => {
    const m = /^\| (C-\d+) \|/.exec(line);
    if (!m) return;
    if (seen.has(m[1]))
      errors.push(`docs/DBSCHEMA.md: ${m[1]} is on line ${seen.get(m[1])} and line ${i + 1}`);
    else seen.set(m[1], i + 1);
  });

for (const e of errors) console.error(`::error::${e}`);
if (errors.length) process.exit(1);
console.log(`migration numbers unique; ${seen.size} C-nn rows unique`);
