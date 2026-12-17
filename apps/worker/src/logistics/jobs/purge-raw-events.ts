// Age-based purge of raw partner payloads (migration 0190). The database decides everything: with no approved hyperlocal.raw_event_retention_days row it does nothing,
// and without hyperlocal.raw_event_purge_mode = "blank" it only counts (dry run). This job just calls it in small batches until nothing is left or a safety cap is hit.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { Log, PoolLike } from "../types.js";

export interface PurgeSummary {
  result: string;
  batches: number;
  events: number;
  quotes: number;
}

const BATCH = 1000;
const MAX_BATCHES = 20;

export async function runPurgePass(
  opts: { pool?: PoolLike; log?: Log } = {},
): Promise<PurgeSummary> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const sum: PurgeSummary = { result: "none", batches: 0, events: 0, quotes: 0 };
  const client = await pool.connect();
  try {
    for (let i = 0; i < MAX_BATCHES; i += 1) {
      const r = (await client.query(`select logistics.purge_raw_events($1) as r`, [BATCH])).rows[0]
        ?.r as
        | { result?: string; events?: number; quotes?: number; more?: boolean; mode?: string }
        | undefined;
      sum.result = r?.result ?? "none";
      if (r?.result !== "ok") break;
      sum.batches += 1;
      sum.events += r.events ?? 0;
      sum.quotes += r.quotes ?? 0;
      if (!r.more) break;
    }
    if (sum.events + sum.quotes > 0) log.info(sum, "hyperlocal raw-event purge pass");
    return sum;
  } finally {
    client.release();
  }
}

export function startPurgeJob(intervalMs: number): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runPurgePass();
    } catch (err) {
      logger.error({ err }, "hyperlocal purge job: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
