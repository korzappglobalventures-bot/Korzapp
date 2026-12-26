import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../core/db.js", () => ({ getPool: vi.fn() }));

import {
  abortReason,
  DRY_RUN_LIST_CAP,
  runStorageSweepOnce,
  SWEEP_BUCKETS,
  type FetchLike,
} from "./storage-orphan-sweep.js";

const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const names = (n: number, prefix = "f") =>
  Array.from({ length: n }, (_, i) => `${prefix}/${String(i).padStart(4, "0")}.webp`);

interface FakeOpts {
  mode?: "dry_run" | "delete";
  stats?: { listed: number; referenced: number; candidates: number };
  candidates?: string[];
  /** names that stop being orphans between the listing and the delete (recorded in the meantime) */
  rescued?: string[];
  lock?: boolean;
  due?: boolean;
  failOn?: string; // a statement fragment that throws
  max_delete_per_run?: number;
  max_orphan_pct?: number;
}

function fakeDb(o: FakeOpts = {}) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const finishes: unknown[][] = [];
  const stats = o.stats ?? { listed: 100, referenced: 90, candidates: 5 };
  const cands = o.candidates ?? names(stats.candidates);
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (o.failOn && sql.includes(o.failOn)) throw new Error("boom_" + o.failOn);
      if (sql.includes("storage_sweep_lock")) return { rows: [{ l: o.lock ?? true }] };
      if (sql.includes("storage_sweep_unlock")) return { rows: [{}] };
      if (sql.includes("storage_sweep_due")) return { rows: [{ d: o.due ?? true }] };
      if (sql.includes("storage_sweep_begin"))
        return {
          rows: [
            {
              r: {
                run_id: 7,
                mode: o.mode ?? "dry_run",
                requested_mode: o.mode ?? "dry_run",
                downgrade_reason: null,
                grace_days: 7,
                max_delete_per_run: o.max_delete_per_run ?? 500,
                max_orphan_pct: o.max_orphan_pct ?? 20,
                min_files_floor: 20,
              },
            },
          ],
        };
      if (sql.includes("storage_sweep_stats")) return { rows: [{ s: stats }] };
      if (sql.includes("storage_sweep_candidates")) {
        const [, , limit, after] = params as [string, number, number, string | null];
        const rest = cands.filter((n) => after === null || n > after).slice(0, limit);
        return { rows: rest.map((name) => ({ name })) };
      }
      if (sql.includes("storage_sweep_recheck")) {
        const batch = params[2] as string[];
        return { rows: [{ n: batch.filter((n) => !(o.rescued ?? []).includes(n)) }] };
      }
      if (sql.includes("storage_sweep_finish")) {
        finishes.push(params);
        return { rows: [{}] };
      }
      return { rows: [{}] };
    }),
  };
  const of = (frag: string) => calls.filter((c) => c.sql.includes(frag));
  return { db, of, finishes };
}

function fakeFetch(statusFor: (url: string) => number = () => 200) {
  const deleted: string[] = [];
  const f: FetchLike = vi.fn(async (url, init) => {
    deleted.push(`${init.method} ${url}`);
    const status = statusFor(url);
    return { ok: status >= 200 && status < 300, status };
  });
  return { f, deleted };
}

const mk = (
  d: ReturnType<typeof fakeDb>,
  f: FetchLike,
  extra: { allowDelete?: boolean; logger?: ReturnType<typeof log> } = {},
) => ({
  db: d.db,
  fetch: f,
  supabaseUrl: "https://example.test/",
  serviceKey: "svc-key-for-test",
  allowDelete: extra.allowDelete ?? false,
  logger: extra.logger ?? log(),
});

describe("allowlist", () => {
  it("lists exactly the seven approved buckets", () => {
    expect([...SWEEP_BUCKETS]).toEqual([
      "product-media",
      "store-logos",
      "pack-proof",
      "delivery-proof",
      "data-exports",
      "return-evidence",
      "ticket-attachments",
    ]);
  });

  it("matches the database allowlist in migration 0226", () => {
    const sql = readFileSync(
      new URL("../../../../../supabase/migrations/0226_ticket_attachments.sql", import.meta.url),
      "utf8",
    );
    const m = sql.match(/select array\[([^\]]+)\]::text\[\]/);
    expect(m).not.toBeNull();
    const inSql = [...m![1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(inSql).toEqual([...SWEEP_BUCKETS]);
  });

  it.each(["kyc-documents", "payout-proof", "cms-banners", "nope", ""])(
    "refuses %s before touching the database",
    async (bucket) => {
      const d = fakeDb();
      const f = fakeFetch();
      await expect(runStorageSweepOnce(mk(d, f.f), { buckets: [bucket] })).rejects.toThrow(
        /bucket_not_allowed/,
      );
      expect(d.db.query).not.toHaveBeenCalled();
      expect(f.deleted).toEqual([]);
    },
  );
});

describe("abortReason", () => {
  const cfg = { max_orphan_pct: 20, min_files_floor: 20 };
  it("passes a normal bucket", () =>
    expect(abortReason({ listed: 100, referenced: 90, candidates: 10 }, cfg)).toBeNull());
  it("passes a tiny bucket even when most files are orphans (under the floor)", () =>
    expect(abortReason({ listed: 4, referenced: 1, candidates: 3 }, cfg)).toBeNull());
  it("aborts when orphans exceed the share and the floor", () =>
    expect(abortReason({ listed: 100, referenced: 60, candidates: 40 }, cfg)).toBe(
      "too_many_orphans",
    ));
  it("does not abort exactly at the share", () =>
    expect(abortReason({ listed: 200, referenced: 140, candidates: 40 }, cfg)).toBeNull());
  it("aborts when nothing at all is referenced but many files look orphaned", () =>
    expect(abortReason({ listed: 50, referenced: 0, candidates: 50 }, cfg)).toBe(
      "no_references_found",
    ));
});

describe("dry run", () => {
  it("never deletes, records every candidate path in full, and logs no path", async () => {
    const all = names(60);
    const d = fakeDb({
      mode: "dry_run",
      stats: { listed: 1000, referenced: 940, candidates: 60 },
      candidates: all,
    });
    const f = fakeFetch();
    const logger = log();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true, logger }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(f.deleted).toEqual([]);
    expect(results[0]).toMatchObject({ status: "completed", mode: "dry_run", candidates: 60 });
    const fin = d.finishes[0]!;
    expect(fin[1]).toBe("completed");
    expect(JSON.parse(fin[8] as string)).toEqual(all); // the full list, not a sample
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("0001.webp");
  });

  it("pages through more than one page of candidates", async () => {
    const all = names(2500);
    const d = fakeDb({
      stats: { listed: 100000, referenced: 90000, candidates: 2500 },
      candidates: all,
    });
    const f = fakeFetch();
    await runStorageSweepOnce(mk(d, f.f), { buckets: ["product-media"], force: true });
    expect(JSON.parse(d.finishes[0]![8] as string)).toEqual(all);
    expect(d.of("storage_sweep_candidates").length).toBe(3);
  });

  it("aborts instead of recording a list nobody can read through", async () => {
    const d = fakeDb({
      max_orphan_pct: 100,
      stats: { listed: 30000, referenced: 5000, candidates: DRY_RUN_LIST_CAP + 1 },
    });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f), {
      buckets: ["pack-proof"],
      force: true,
    });
    expect(results[0]).toMatchObject({ status: "aborted", reason: "list_too_long" });
    expect(f.deleted).toEqual([]);
    expect(d.of("storage_sweep_candidates")).toHaveLength(0);
  });
});

describe("real deletion", () => {
  it("deletes only the names the database returned and re-checked", async () => {
    const all = names(5);
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 100, referenced: 95, candidates: 5 },
      candidates: all,
      rescued: [all[2]!],
    });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["data-exports"],
      force: true,
    });
    expect(results[0]).toMatchObject({ status: "completed", mode: "delete", deleted: 4 });
    expect(f.deleted).toHaveLength(4);
    expect(
      f.deleted.every((u) =>
        u.startsWith("DELETE https://example.test/storage/v1/object/data-exports/"),
      ),
    ).toBe(true);
    expect(f.deleted.join("\n")).not.toContain(all[2]!);
    expect(JSON.parse(d.finishes[0]![8] as string)).toEqual(all.filter((n) => n !== all[2]));
  });

  it("deletes at most the per-run cap, in batches of 100, rechecking each batch", async () => {
    const all = names(300);
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 5000, referenced: 4700, candidates: 300 },
      candidates: all,
      max_delete_per_run: 250,
    });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["delivery-proof"],
      force: true,
    });
    expect(results[0]!.deleted).toBe(250);
    expect(f.deleted).toHaveLength(250);
    expect(d.of("storage_sweep_recheck")).toHaveLength(3); // 100 + 100 + 50
    expect(f.deleted.join("\n")).not.toContain(all[250]!);
  });

  it("encodes the path and sends the service key", async () => {
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 100, referenced: 98, candidates: 1 },
      candidates: ["sellers/a b/logo/x.webp"],
    });
    const f = fakeFetch();
    await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["store-logos"],
      force: true,
    });
    const call = (f.f as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(call[0]).toBe(
      "https://example.test/storage/v1/object/store-logos/sellers/a%20b/logo/x.webp",
    );
    expect(call[1].headers.authorization).toBe("Bearer svc-key-for-test");
  });

  it("treats a 404 as already gone and stops after repeated errors", async () => {
    const all = names(8);
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 100, referenced: 92, candidates: 8 },
      candidates: all,
    });
    const f = fakeFetch((url) => (url.includes("0000.webp") ? 404 : 500));
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(results[0]).toMatchObject({
      status: "aborted",
      reason: "delete_errors",
      deleted: 0,
      errors: 5,
    });
    expect(f.deleted).toHaveLength(6); // one 404 then five errors
  });
});

describe("safety stops", () => {
  it("aborts a bucket with too many orphans and deletes nothing, even in delete mode", async () => {
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 100, referenced: 50, candidates: 50 },
      candidates: names(50),
    });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["product-media"],
      force: true,
    });
    expect(results[0]).toMatchObject({ status: "aborted", reason: "too_many_orphans", deleted: 0 });
    expect(f.deleted).toEqual([]);
    expect(d.of("storage_sweep_candidates")).toHaveLength(0);
  });

  it("deletes nothing when the reference query fails, and records a failed run", async () => {
    const d = fakeDb({ mode: "delete", failOn: "storage_sweep_stats" });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["product-media"],
      force: true,
    });
    expect(results[0]).toMatchObject({ status: "failed", deleted: 0 });
    expect(f.deleted).toEqual([]);
    expect(d.finishes[0]![1]).toBe("failed");
  });

  it("deletes nothing when the candidate listing fails", async () => {
    const d = fakeDb({
      mode: "delete",
      stats: { listed: 100, referenced: 98, candidates: 2 },
      failOn: "storage_sweep_candidates",
    });
    const f = fakeFetch();
    const { results } = await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(results[0]!.status).toBe("failed");
    expect(f.deleted).toEqual([]);
  });

  it("skips the whole pass when another worker holds the lock", async () => {
    const d = fakeDb({ lock: false });
    const f = fakeFetch();
    const r = await runStorageSweepOnce(mk(d, f.f), { force: true });
    expect(r).toEqual({ lockBusy: true, results: [] });
    expect(d.of("storage_sweep_begin")).toHaveLength(0);
    expect(d.of("storage_sweep_unlock")).toHaveLength(0);
  });

  it("releases the lock even when a bucket fails", async () => {
    const d = fakeDb({ failOn: "storage_sweep_stats" });
    await runStorageSweepOnce(mk(d, fakeFetch().f), { force: true });
    expect(d.of("storage_sweep_unlock")).toHaveLength(1);
    expect(d.of("storage_sweep_begin")).toHaveLength(SWEEP_BUCKETS.length); // one bad bucket does not stop the others
  });

  it("skips a bucket that is not due unless forced", async () => {
    const d = fakeDb({ due: false });
    const r = await runStorageSweepOnce(mk(d, fakeFetch().f));
    expect(r.results.every((x) => x.status === "skipped")).toBe(true);
    expect(d.of("storage_sweep_begin")).toHaveLength(0);
  });

  it("passes the env switch to the database, which decides the mode", async () => {
    const d = fakeDb();
    await runStorageSweepOnce(mk(d, fakeFetch().f, { allowDelete: false }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(d.of("storage_sweep_begin")[0]!.params).toEqual(["store-logos", false]);
    const d2 = fakeDb();
    await runStorageSweepOnce(mk(d2, fakeFetch().f, { allowDelete: true }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(d2.of("storage_sweep_begin")[0]!.params).toEqual(["store-logos", true]);
  });

  it("does not delete when the database downgraded a delete request to a dry run", async () => {
    const d = fakeDb({ mode: "dry_run", stats: { listed: 100, referenced: 95, candidates: 5 } });
    const f = fakeFetch();
    await runStorageSweepOnce(mk(d, f.f, { allowDelete: true }), {
      buckets: ["store-logos"],
      force: true,
    });
    expect(f.deleted).toEqual([]);
  });
});
