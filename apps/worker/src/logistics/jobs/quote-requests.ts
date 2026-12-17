// Delivery quotes for checkout (docs/HYPERLOCAL-PLAN.md H3). The storefront asks api.request_delivery_quote; this job claims the open requests, asks the provider
// adapters in priority order and stores the answer in the 10-minute quote cache (logistics.quote_store). Replaces the planned delivery-quote Edge Function:
// no deploy and no secret held by a caller. Idle until the database says HYPERLOCAL is on (quote_requests_claim returns nothing otherwise).
// Rule: the first SERVICEABLE answer wins and is stored. If no provider can serve the route, one unserviceable answer is stored so checkout can say so.
// A provider that errors or is not configured is skipped; if none answered at all the request is marked failed (checkout asks again after two minutes).
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { QuoteResult } from "../adapters/provider.js";
import type { HyperlocalRegistry } from "../registry.js";
import type { Db, Log, PoolLike } from "../types.js";

const LOCK_KEY = 72003;

export interface QuoteSummary {
  claimed: number;
  stored: number;
  failed: number;
}

interface Req {
  id: string;
  pickup_pincode: string;
  drop_pincode: string;
  vehicle: string;
  weight_band: string;
}
interface Acc {
  id: string;
  provider: string;
}

async function store(db: Db, acc: string, r: Req, q: QuoteResult): Promise<void> {
  await db.query(`select logistics.quote_store($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) as r`, [
    acc,
    r.pickup_pincode,
    r.drop_pincode,
    r.vehicle,
    r.weight_band,
    q.serviceable,
    q.serviceable ? (q.farePaise ?? null) : null,
    q.etaMinutes ?? null,
    q.raw ? JSON.stringify(q.raw) : null,
  ]);
}

export async function runQuotePass(
  providers: HyperlocalRegistry,
  opts: { pool?: PoolLike; log?: Log } = {},
): Promise<QuoteSummary | null> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const sum: QuoteSummary = { claimed: 0, stored: 0, failed: 0 };
  const client = await pool.connect();
  try {
    const got = await client.query(`select pg_try_advisory_lock($1) as ok`, [LOCK_KEY]);
    if (!got.rows[0]?.ok) return null;
    try {
      const reqs = (await client.query(`select logistics.quote_requests_claim(10) as r`)).rows[0]
        ?.r as Req[] | undefined;
      if (!reqs?.length) return sum;
      const accounts = (await client.query(`select logistics.quote_accounts() as r`)).rows[0]
        ?.r as Acc[];
      for (const r of reqs) {
        sum.claimed += 1;
        let answered = false;
        let unserviceable: { acc: string; q: QuoteResult } | null = null;
        let served = false;
        for (const a of accounts ?? []) {
          const p = providers.get(a.provider);
          if (!p) continue;
          try {
            const q = await p.quote({
              pickupPincode: r.pickup_pincode,
              dropPincode: r.drop_pincode,
              vehicle: r.vehicle,
              weightBand: r.weight_band,
            });
            answered = true;
            if (q.serviceable && q.farePaise !== undefined) {
              await store(client, a.id, r, q);
              served = true;
              break;
            }
            unserviceable ??= { acc: a.id, q: { ...q, serviceable: false } };
          } catch (err) {
            log.warn({ err, provider: a.provider }, "hyperlocal quote: provider did not answer");
          }
        }
        if (!served && unserviceable) await store(client, unserviceable.acc, r, unserviceable.q);
        await client.query(`select logistics.quote_request_done($1, $2) as r`, [r.id, answered]);
        if (answered) sum.stored += 1;
        else sum.failed += 1;
      }
      return sum;
    } finally {
      await client.query(`select pg_advisory_unlock($1)`, [LOCK_KEY]).catch(() => undefined);
    }
  } finally {
    client.release();
  }
}

export function startQuoteJob(providers: HyperlocalRegistry, intervalMs = 2000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runQuotePass(providers);
    } catch (err) {
      logger.error({ err }, "hyperlocal quote job: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
