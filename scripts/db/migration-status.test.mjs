// Run: node --test scripts/db/migration-status.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { join, resolve } from "node:path";
import { findLoader, loaderCandidates } from "./migration-status.mjs";

const rel = join("apps", "worker", "_dbcommon.mjs");

test("looks in this checkout first, then in the main checkout of a worktree", () => {
  const root = resolve("/repo/.claude/worktrees/w1");
  const common = resolve("/repo/.git");
  assert.deepEqual(loaderCandidates(root, common), [join(root, rel), join(resolve("/repo"), rel)]);
});

test("a relative git common dir is resolved against the checkout", () => {
  const root = resolve("/repo");
  assert.deepEqual(loaderCandidates(root, ".git"), [join(root, rel)]);
});

test("returns the first candidate that exists, or null (CI: no loader)", () => {
  const root = resolve("/repo/.claude/worktrees/w1");
  const common = resolve("/repo/.git");
  const main = join(resolve("/repo"), rel);
  assert.equal(
    findLoader(root, common, (f) => f === main),
    main,
  );
  assert.equal(
    findLoader(root, common, () => false),
    null,
  );
  assert.equal(
    findLoader(root, null, () => false),
    null,
  );
});
