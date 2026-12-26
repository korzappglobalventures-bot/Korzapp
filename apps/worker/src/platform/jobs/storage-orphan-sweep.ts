// Storage orphan sweep (docs/DBSCHEMA.md C-100, migration 0097). Finds files in Supabase Storage that no database row points to and are older than
// the grace period, and deletes them. It is a DRY RUN unless three things are all true (the database decides, see platform.storage_sweep_begin):
//   1. an approved config row storage.orphan_sweep.mode = 'delete',
//   2. this worker has STORAGE_SWEEP_ALLOW_DELETE=true,
//   3. that bucket has a completed dry run that listed at least one file and finished within storage.orphan_sweep.dry_run_max_age_days
//      (default 7; migration 0101, C-104). Read the dry-run candidate list (platform.storage_sweep_run.paths) before approving the config row.
// Only the buckets in SWEEP_BUCKETS can be swept; the database refuses every other bucket as well (allowlist, never a denylist). kyc-documents and
// payout-proof are NOT on it: their retention rules are still [VERIFY]. A new bucket needs its own reference rule in platform.storage_sweep_objects (latest: 0226), a test, and an entry here.
// Safety: one advisory lock for the whole pass; stats and the candidate list come from one SQL snapshot; each batch is re-checked right before it is
// deleted; deletions are capped per run; a failing reference query, a bucket with no references at all, or too many orphans abort the bucket and delete
// nothing; every run is recorded in platform.storage_sweep_run (a dry run keeps every candidate path there). Paths are never logged, only counts.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { Db, Log } from "../../payments/types.js";

/** The only buckets this job may touch. Keep in step with platform.storage_sweep_buckets() in migration 0226 (a test compares them). */
export const SWEEP_BUCKETS = [
  "product-media",
  "store-logos",
  "pack-proof",
  "delivery-proof",
  "data-exports",
  "return-evidence",
  "ticket-attachments",
] as const;
export type SweepBucket = (typeof SWEEP_BUCKETS)[number];

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number }>;

export interface SweepDeps {
  db: Db;
  fetch: FetchLike;
  supabaseUrl: string;
  serviceKey: string;
  /** STORAGE_SWEEP_ALLOW_DELETE: the deployment-level key. False = this worker can only dry-run. */
  allowDelete: boolean;
  logger: Log;
}

interface BeginInfo {
  run_id: number;
  mode: "dry_run" | "delete";
  requested_mode: "dry_run" | "delete";
  downgrade_reason: string | null;
  grace_days: number;
  max_delete_per_run: number;
  max_orphan_pct: number;
  min_files_floor: number;
}
export interface SweepStats {
  listed: number;
  referenced: number;
  candidates: number;
}
export interface BucketResult {
  bucket: string;
  status: "completed" | "aborted" | "failed" | "skipped";
  mode?: "dry_run" | "delete";
  candidates: number;
  deleted: number;
  errors: number;
  reason?: string;
}
export interface SweepPassResult {
  lockBusy: boolean;
  results: BucketResult[];
}

const DELETE_BATCH = 100; // files re-checked and deleted together
const LIST_PAGE = 1000;
/** A dry run records every path; past this many the list is too long to approve from and the run is aborted. */
export const DRY_RUN_LIST_CAP = 20000;
const MAX_DELETE_ERRORS = 5;

function isAllowed(bucket: string): bucket is SweepBucket {
  return (SWEEP_BUCKETS as readonly string[]).includes(bucket);
}

function objectUrl(base: string, bucket: string, path: string): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${base.replace(/\/+$/, "")}/storage/v1/object/${bucket}/${encoded}`;
}

/** Pure: the reason to stop before deleting anything, or null. */
export function abortReason(
  s: SweepStats,
  cfg: { max_orphan_pct: number; min_files_floor: number },
): string | null {
  if (s.referenced === 0 && s.candidates > cfg.min_files_floor) return "no_references_found";
  if (s.candidates > cfg.min_files_floor && s.candidates * 100 > s.listed * cfg.max_orphan_pct) {
    return "too_many_orphans";
  }
  return null;
}

async function listCandidates(
  db: Db,
  bucket: string,
  graceDays: number,
  max: number,
): Promise<string[]> {
  const out: string[] = [];
  let after: string | null = null;
  while (out.length < max) {
    const limit = Math.min(LIST_PAGE, max - out.length);
    const { rows } = (await db.query(
      `select name from platform.storage_sweep_candidates($1::text, $2::int, $3::int, $4::text)`,
      [bucket, graceDays, limit, after],
    )) as { rows: Array<{ name: string }> };
    for (const r of rows) out.push(r.name);
    if (rows.length < limit) break;
    after = rows[rows.length - 1]!.name;
  }
  return out;
}

async function sweepBucket(deps: SweepDeps, bucket: SweepBucket): Promise<BucketResult> {
  const { db } = deps;
  const { rows: b } = await db.query(
    `select platform.storage_sweep_begin($1::text, $2::boolean) as r`,
    [bucket, deps.allowDelete],
  );
  const begin = b[0].r as BeginInfo;
  if (begin.requested_mode === "delete" && begin.mode === "dry_run") {
    deps.logger.warn(
      { bucket, reason: begin.downgrade_reason },
      "storage sweep: delete was requested but this run is a dry run",
    );
  }
  let stats: SweepStats = { listed: 0, referenced: 0, candidates: 0 };
  let paths: string[] = [];
  let deleted = 0;
  let errors = 0;

  const finish = async (status: "completed" | "aborted" | "failed", reason: string | null) => {
    await db.query(
      `select platform.storage_sweep_finish($1::bigint, $2::text, $3::text, $4::int, $5::int, $6::int, $7::int, $8::int, $9::jsonb)`,
      [
        begin.run_id,
        status,
        reason,
        stats.listed,
        stats.referenced,
        stats.candidates,
        deleted,
        errors,
        JSON.stringify(paths),
      ],
    );
    const result: BucketResult = {
      bucket,
      status,
      mode: begin.mode,
      candidates: stats.candidates,
      deleted,
      errors,
      ...(reason ? { reason } : {}),
    };
    deps.logger.info(
      { ...result, run_id: begin.run_id, listed: stats.listed, referenced: stats.referenced },
      "storage sweep: bucket done",
    );
    return result;
  };

  try {
    const { rows } = await db.query(`select platform.storage_sweep_stats($1::text, $2::int) as s`, [
      bucket,
      begin.grace_days,
    ]);
    stats = rows[0].s as SweepStats;

    const stop = abortReason(stats, begin);
    if (stop) return await finish("aborted", stop);

    if (begin.mode === "dry_run") {
      if (stats.candidates > DRY_RUN_LIST_CAP) return await finish("aborted", "list_too_long");
      paths = await listCandidates(db, bucket, begin.grace_days, DRY_RUN_LIST_CAP);
      return await finish("completed", null);
    }

    // Real deletion: at most max_delete_per_run files, in batches, each batch re-checked right before it goes.
    const names = await listCandidates(
      db,
      bucket,
      begin.grace_days,
      Math.min(begin.max_delete_per_run, DRY_RUN_LIST_CAP),
    );
    for (let i = 0; i < names.length; i += DELETE_BATCH) {
      const batch = names.slice(i, i + DELETE_BATCH);
      const { rows: again } = await db.query(
        `select platform.storage_sweep_recheck($1::text, $2::int, $3::text[]) as n`,
        [bucket, begin.grace_days, batch],
      );
      const still = (again[0].n as string[]) ?? [];
      for (const name of still) {
        paths.push(name);
        const res = await deps.fetch(objectUrl(deps.supabaseUrl, bucket, name), {
          method: "DELETE",
          headers: { authorization: `Bearer ${deps.serviceKey}`, apikey: deps.serviceKey },
        });
        if (res.ok) deleted += 1;
        else if (res.status !== 404) errors += 1; // 404: already gone, nothing to count
        if (errors >= MAX_DELETE_ERRORS) return await finish("aborted", "delete_errors");
      }
    }
    return await finish("completed", null);
  } catch (err) {
    const cls = err instanceof Error ? err.message.slice(0, 60) : "unknown";
    deps.logger.error({ bucket, error: cls }, "storage sweep: bucket failed, nothing more deleted");
    try {
      return await finish("failed", `error: ${cls}`.replace(/[^\x20-\x7e]/g, "_"));
    } catch {
      return { bucket, status: "failed", candidates: stats.candidates, deleted, errors };
    }
  }
}

/**
 * One pass over the allowed buckets. `force` skips the per-bucket cadence check (a manual dry run). `buckets` can only narrow the allowlist:
 * a name outside it throws before anything runs.
 */
export async function runStorageSweepOnce(
  deps: SweepDeps,
  opts: { force?: boolean; buckets?: readonly string[] } = {},
): Promise<SweepPassResult> {
  const wanted = opts.buckets ?? SWEEP_BUCKETS;
  for (const b of wanted) {
    if (!isAllowed(b)) throw new Error(`bucket_not_allowed: ${b}`);
  }
  const { rows } = await deps.db.query(`select platform.storage_sweep_lock() as l`);
  if (!rows[0].l) {
    deps.logger.info({}, "storage sweep: another worker holds the lock, skipping");
    return { lockBusy: true, results: [] };
  }
  const results: BucketResult[] = [];
  try {
    for (const bucket of wanted as readonly SweepBucket[]) {
      if (!opts.force) {
        const due = await deps.db.query(`select platform.storage_sweep_due($1::text) as d`, [
          bucket,
        ]);
        if (!due.rows[0].d) {
          results.push({ bucket, status: "skipped", candidates: 0, deleted: 0, errors: 0 });
          continue;
        }
      }
      results.push(await sweepBucket(deps, bucket));
    }
  } finally {
    await deps.db.query(`select platform.storage_sweep_unlock()`);
  }
  return { lockBusy: false, results };
}

/** Starts the loop (a cheap check every `intervalMs`; a bucket really runs once per configured interval). Returns a stop function. */
export function startStorageOrphanSweep(
  cfg: { supabaseUrl: string; serviceKey: string; allowDelete: boolean },
  intervalMs = 3_600_000,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      const client = await getPool().connect();
      try {
        // the pool default (15 s) is too short for a large bucket; reset before the connection goes back
        await client.query(`set statement_timeout = '120s'`);
        await runStorageSweepOnce({
          db: client,
          fetch: (url, init) => fetch(url, init),
          supabaseUrl: cfg.supabaseUrl,
          serviceKey: cfg.serviceKey,
          allowDelete: cfg.allowDelete,
          logger,
        });
      } finally {
        await client.query(`reset statement_timeout`).catch(() => undefined);
        client.release();
      }
    } catch (err) {
      logger.error({ err }, "storage sweep: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
