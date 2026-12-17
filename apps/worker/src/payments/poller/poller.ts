// The single payments poller (docs/RAZORPAY-PLAN.md D4, slice S6): ONE loop framework with a handler per object kind (open intents and the
// reconciliation; transfers join in slice S5 by adding a handler, nothing else changes). It replaces the separate timers.
//
// Safety rules kept here:
//  * a handler runs only while it holds a DATABASE lease (api.poller_acquire): two workers never run one handler, a crashed worker's lease expires, and
//    the same row carries "next due" so a failure backs off for as long as asked, even across restarts;
//  * bounded batches: each handler states its own limit; this file never loops over unbounded work;
//  * no blind retries: a failed pass is not repeated inside the pass; the poller waits for the backoff and the handler starts from the database state
//    (intents resolve by FETCHING first, plan D1);
//  * every Razorpay call goes through the provider adapter (plain fetch, no retry of its own); the poller itself only READS from Razorpay (money-changing
//    calls stay in the refund executor, wrapped by payments.provider_action);
//  * nothing secret is logged: a failure is named by a short class, never a message or a body.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { Db, Log, PoolLike } from "../types.js";
import { DEFAULT_BACKOFF, type BackoffOptions, backoffSeconds, classifyError } from "./backoff.js";

export interface HandlerContext {
  db: Db;
  log: Log;
}

export interface PollerHandler {
  /** lower-case letters and underscore, up to 40 (payments.poller_state.name) */
  name: string;
  /** seconds between two successful passes (also the loop's own cadence) */
  intervalSeconds: number;
  /** how long the lease lasts if the worker dies mid-pass (5 to 3600) */
  leaseSeconds: number;
  run(ctx: HandlerContext): Promise<void>;
}

export type PassResult = "skipped" | "ok" | "failed";

export interface RunDeps {
  pool: PoolLike;
  holder: string;
  log?: Log;
  rand?: () => number;
  backoff?: BackoffOptions;
}

const failures = new Map<string, number>();

/** One attempt at one handler: lease, run, record the outcome. Never throws for a handler failure (it is recorded and backed off). */
export async function runHandlerOnce(deps: RunDeps, handler: PollerHandler): Promise<PassResult> {
  const log = deps.log ?? logger;
  const client = await deps.pool.connect();
  try {
    const got = await client.query(`select api.poller_acquire($1, $2, $3) as ok`, [
      handler.name,
      deps.holder,
      handler.leaseSeconds,
    ]);
    if (got.rows[0]?.ok !== true) return "skipped";
    try {
      await handler.run({ db: client, log });
    } catch (err) {
      const c = classifyError(err);
      const n = (failures.get(handler.name) ?? 0) + 1;
      failures.set(handler.name, n);
      const delay = backoffSeconds(n, deps.backoff ?? DEFAULT_BACKOFF, deps.rand, c.floorSeconds);
      log.error(
        { handler: handler.name, error_class: c.errorClass, failures: n, retry_in_seconds: delay },
        "payments poller: pass failed, backing off",
      );
      await client.query(`select api.poller_complete($1, $2, false, $3, $4) as ok`, [
        handler.name,
        deps.holder,
        c.errorClass,
        delay,
      ]);
      return "failed";
    }
    failures.delete(handler.name);
    await client.query(`select api.poller_complete($1, $2, true, null, $3) as ok`, [
      handler.name,
      deps.holder,
      Math.max(0, Math.ceil(handler.intervalSeconds)),
    ]);
    return "ok";
  } finally {
    client.release();
  }
}

/** Test aid: forget the in-memory failure counters. */
export function resetPollerFailures(): void {
  failures.clear();
}

/**
 * Starts one independent loop per handler (a slow reconciliation must not delay the intent poll) and returns a stop function. A pass that is not due or whose
 * lease is held elsewhere is simply skipped.
 */
export function startPoller(
  handlers: readonly PollerHandler[],
  holder: string,
  opts: { pool?: PoolLike; log?: Log } = {},
): () => void {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  let stopped = false;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  for (const h of handlers) {
    const tick = async () => {
      if (stopped) return;
      try {
        await runHandlerOnce({ pool, holder, log }, h);
      } catch (err) {
        log.error(
          { handler: h.name, error_class: classifyError(err).errorClass },
          "payments poller: lease step failed",
        );
      }
      if (!stopped)
        timers.set(
          h.name,
          setTimeout(() => void tick(), Math.max(1000, h.intervalSeconds * 1000)),
        );
    };
    void tick();
  }
  return () => {
    stopped = true;
    for (const t of timers.values()) clearTimeout(t);
  };
}
