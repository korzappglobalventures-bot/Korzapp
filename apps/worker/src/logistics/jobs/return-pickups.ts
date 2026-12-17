// Rider pickups of returns (migration 0194, docs/HYPERLOCAL-PLAN.md T4). One pass, singleton by advisory lock:
//   1. stale: a pickup left in `requested` after begin (the worker died between begin and result) is failed as a timeout, never called a second time.
//   2. cancel: a pickup the seller or staff asked to cancel, or whose return ended: cancel at the partner and record it.
//   3. book: every requested pickup: begin, ask the partner for a quote (the same cache as the forward flow), book, record the answer. The pickup address is the customer's,
//      the drop is the shop's. The partner is called only with our business key `retpick:{return}:{attempt}` and is never assumed to de-duplicate.
// Nothing here moves a return or posts money: the return still ends with the pickup code or the staff override.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { type BookFailure, ProviderNotConfigured, ProviderTimeout } from "../adapters/provider.js";
import type { HyperlocalRegistry } from "../registry.js";
import type { Db, Log, PoolLike } from "../types.js";

const LOCK_KEY = 72005;
const MAX_STEPS = 3;

export interface ReturnPickupSummary {
  booked: number;
  failed: number;
  cancelled: number;
  expired: number;
  errors: number;
}

interface Begun {
  result: string;
  pickup_id: string;
  idempotency_key: string;
  provider: string;
  provider_account_id: string;
  reference: string;
  pickup: { shop: string; label: string; address: unknown; pincode: string; phone?: string };
  drop: {
    name: string;
    phone: string;
    line1: string;
    line2?: string | null;
    city: string;
    pincode: string;
  };
  items: number;
  weight_band: string;
  vehicle: string;
}

const one = async (db: Db, sql: string, params: unknown[]) =>
  (await db.query(sql, params)).rows[0]?.r as Record<string, unknown> | undefined;

async function bookOne(
  db: Db,
  providers: HyperlocalRegistry,
  pickupId: string,
  sum: ReturnPickupSummary,
  log: Log,
): Promise<void> {
  let id = pickupId;
  for (let step = 0; step < MAX_STEPS; step++) {
    const begun = (await one(db, `select logistics.return_pickup_begin($1::uuid) as r`, [id])) as
      Begun | undefined;
    if (!begun || begun.result !== "begun") return;
    const fail = async (code: BookFailure, externalId: string | null = null) => {
      const r = await one(
        db,
        `select logistics.return_pickup_result($1::uuid, 'failed', $2, null, null, null, $3) as r`,
        [begun.pickup_id, externalId, code],
      );
      sum.failed += 1;
      return r;
    };
    const provider = providers.get(begun.provider);
    if (!provider) {
      const r = await fail("provider_error");
      if (r?.["result"] !== "fallback") return;
      const n = (r?.["next_pickup_id"] as string | undefined) ?? null;
      if (!n) return;
      id = n;
      continue;
    }
    try {
      const q = await provider.quote({
        pickupPincode: begun.pickup.pincode,
        dropPincode: begun.drop.pincode,
        vehicle: begun.vehicle,
        weightBand: begun.weight_band,
      });
      let r: Record<string, unknown> | undefined;
      if (!q.serviceable) {
        r = await fail("unserviceable");
      } else {
        const booked = await provider.book({
          idempotencyKey: begun.idempotency_key,
          reference: begun.reference,
          pickup: begun.pickup,
          drop: begun.drop,
          items: begun.items,
          weightBand: begun.weight_band,
          vehicle: begun.vehicle,
          ...(q.farePaise !== undefined ? { quotedFarePaise: q.farePaise } : {}),
        });
        if (!booked.ok) {
          r = await fail(booked.failureCode, booked.externalId ?? null);
        } else {
          r = await one(
            db,
            `select logistics.return_pickup_result($1::uuid, 'booked', $2, $3::bigint, $4, $5) as r`,
            [
              begun.pickup_id,
              booked.externalId,
              booked.farePaise,
              booked.trackingUrl ?? null,
              booked.riderLabel ?? null,
            ],
          );
          if (r?.["result"] === "booked") {
            sum.booked += 1;
            return;
          }
          if (r?.["cancel_external_id"]) {
            await provider
              .cancel(String(r["cancel_external_id"]))
              .catch((err: unknown) =>
                log.error({ err, pickup_id: begun.pickup_id }, "return pickup: cancel failed"),
              );
          }
          return;
        }
      }
      if (r?.["result"] !== "fallback") return;
      const n = (r?.["next_pickup_id"] as string | undefined) ?? null;
      if (!n) return;
      id = n;
    } catch (err) {
      const code: BookFailure = err instanceof ProviderTimeout ? "timeout" : "provider_error";
      if (err instanceof ProviderNotConfigured)
        log.warn({ provider: begun.provider }, "return pickup: provider not configured");
      else log.error({ err, pickup_id: begun.pickup_id }, "return pickup: booking call failed");
      const r = await fail(code);
      if (r?.["result"] !== "fallback") return;
      const n = (r?.["next_pickup_id"] as string | undefined) ?? null;
      if (!n) return;
      id = n;
    }
  }
}

export async function runReturnPickupPass(
  providers: HyperlocalRegistry,
  opts: { pool?: PoolLike; log?: Log } = {},
): Promise<ReturnPickupSummary | null> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const sum: ReturnPickupSummary = { booked: 0, failed: 0, cancelled: 0, expired: 0, errors: 0 };
  const client = await pool.connect();
  try {
    const got = await client.query(`select pg_try_advisory_lock($1) as ok`, [LOCK_KEY]);
    if (!got.rows[0]?.ok) return null;
    try {
      const exp = await client.query(`select logistics.return_pickup_expire_stale(180) as r`);
      sum.expired = Number(exp.rows[0]?.r ?? 0);
      const toCancel = (await one(client, `select logistics.return_pickups_to_cancel(20) as r`, [
        // no params
      ])) as unknown as Array<{ pickup_id: string; external_id: string | null; provider: string }>;
      for (const c of Array.isArray(toCancel) ? toCancel : []) {
        try {
          const p = providers.get(c.provider);
          const ok = c.external_id && p ? (await p.cancel(c.external_id)).ok : false;
          const r = await one(
            client,
            `select logistics.return_pickup_cancel_done($1::uuid, $2::boolean) as r`,
            [c.pickup_id, ok],
          );
          if (r?.["result"] === "cancelled") sum.cancelled += 1;
        } catch (err) {
          sum.errors += 1;
          log.error({ err, pickup_id: c.pickup_id }, "return pickup: cancel failed, will retry");
        }
      }
      const list = (await one(
        client,
        `select logistics.return_pickups_to_book(20) as r`,
        [],
      )) as unknown as Array<{
        pickup_id: string;
      }>;
      for (const b of Array.isArray(list) ? list : []) {
        try {
          await bookOne(client, providers, b.pickup_id, sum, log);
        } catch (err) {
          sum.errors += 1;
          log.error({ err, pickup_id: b.pickup_id }, "return pickup: booking pass failed");
        }
      }
    } finally {
      await client.query(`select pg_advisory_unlock($1)`, [LOCK_KEY]).catch(() => undefined);
    }
    return sum;
  } finally {
    client.release();
  }
}

export function startReturnPickupJob(providers: HyperlocalRegistry, intervalMs = 5000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runReturnPickupPass(providers);
    } catch (err) {
      logger.error({ err }, "return pickup job: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
