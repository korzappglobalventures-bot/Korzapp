// The booking job (docs/HYPERLOCAL-PLAN.md H2). One pass, singleton by advisory lock:
//   1. book: every HYPERLOCAL shipment waiting at `packed` (logistics.shipments_to_book): begin a booking, take a fresh quote (cache, else ask the provider and store it),
//      book at the partner, record the answer; on failure the database says whether to fall back to the next provider or hand the shipment to the ops desk.
//   2. cancel: every booking with a cancel request: cancel at the partner, record it (and rebook when the request asked for it).
//   3. stale: a booking left in `requested` (the worker died between begin and result): look it up at the partner by our reference, else fail it as `timeout`.
// The partner is called ONLY with our business key `book:{shipment}:{attempt}` and is never assumed to de-duplicate (RULES line 50); a retry of the same attempt
// finds the live booking in the database and does not call the partner again.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import {
  type BookFailure,
  type HyperlocalProvider,
  ProviderNotConfigured,
  ProviderTimeout,
} from "../adapters/provider.js";
import type { HyperlocalRegistry } from "../registry.js";
import type { Db, Log, PoolLike } from "../types.js";

const LOCK_KEY = 72001; // advisory lock: one booking pass at a time across workers
const MAX_STEPS = 8; // safety: attempts are capped at 6 in the database

export interface BookingSummary {
  booked: number;
  failed: number;
  unavailable: number;
  cancelled: number;
  recovered: number;
  errors: number;
}

interface Begun {
  result: string;
  booking_id: string;
  idempotency_key: string;
  provider: string;
  provider_account_id: string;
  reference: string;
  pickup: { shop: string; label: string; address: unknown; pincode: string };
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
  shipmentId: string,
  rebook: boolean,
  sum: BookingSummary,
  log: Log,
): Promise<void> {
  let wantRebook = rebook;
  for (let step = 0; step < MAX_STEPS; step++) {
    const begun = (await one(db, `select logistics.booking_begin($1::uuid, $2::boolean) as r`, [
      shipmentId,
      wantRebook,
    ])) as unknown as Begun | undefined;
    wantRebook = false; // a rebook is the first attempt only; the fallback loop then follows the normal rule
    if (!begun || begun.result !== "begun") {
      if (begun?.result === "unavailable") sum.unavailable += 1;
      return;
    }
    const provider = providers.get(begun.provider);
    const fail = async (
      code: BookFailure,
      quoteId: string | null = null,
      externalId: string | null = null,
    ) => {
      const r = await one(
        db,
        `select logistics.booking_result($1::uuid, 'failed', $2::uuid, $3, null, null, $4) as r`,
        [begun.booking_id, quoteId, externalId, code],
      );
      sum.failed += 1;
      return r;
    };
    if (!provider) {
      const r = await fail("provider_error");
      if (r?.["result"] !== "fallback") return;
      continue;
    }
    try {
      // quote: the cache first (10 minutes), else ask the partner and keep the answer
      const cached = (await one(db, `select logistics.fresh_quote($1, $2, $3, $4, $5::uuid) as r`, [
        begun.pickup.pincode,
        begun.drop.pincode,
        begun.vehicle,
        begun.weight_band,
        begun.provider_account_id,
      ])) as { quote_id?: string; serviceable?: boolean; fare_paise?: number } | undefined;
      let quoteId = cached?.quote_id ?? null;
      let serviceable = cached?.serviceable ?? false;
      let fare = cached?.fare_paise ?? undefined;
      if (!quoteId) {
        const q = await provider.quote({
          pickupPincode: begun.pickup.pincode,
          dropPincode: begun.drop.pincode,
          vehicle: begun.vehicle,
          weightBand: begun.weight_band,
        });
        const stored = await db.query(
          `select logistics.quote_store($1::uuid, $2, $3, $4, $5, $6, $7::bigint, $8::int, $9::jsonb) as r`,
          [
            begun.provider_account_id,
            begun.pickup.pincode,
            begun.drop.pincode,
            begun.vehicle,
            begun.weight_band,
            q.serviceable,
            q.farePaise ?? null,
            q.etaMinutes ?? null,
            q.raw ? JSON.stringify(q.raw) : null,
          ],
        );
        quoteId = stored.rows[0]?.r as string;
        serviceable = q.serviceable;
        fare = q.farePaise;
      }
      if (!serviceable) {
        const r = await fail("unserviceable", quoteId);
        if (r?.["result"] !== "fallback") return;
        continue;
      }
      const booked = await provider.book({
        idempotencyKey: begun.idempotency_key,
        reference: begun.reference,
        pickup: begun.pickup,
        drop: begun.drop,
        items: begun.items,
        weightBand: begun.weight_band,
        vehicle: begun.vehicle,
        ...(fare !== undefined ? { quotedFarePaise: fare } : {}),
      });
      if (!booked.ok) {
        const r = await fail(booked.failureCode, quoteId, booked.externalId ?? null);
        if (r?.["result"] !== "fallback") return;
        continue;
      }
      const r = await one(
        db,
        `select logistics.booking_result($1::uuid, 'booked', $2::uuid, $3, $4::bigint, $5, null, $6) as r`,
        [
          begun.booking_id,
          quoteId,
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
        // booked at the partner above the allowed price: undo it there, then follow the database's decision
        await provider
          .cancel(String(r["cancel_external_id"]))
          .catch((err: unknown) =>
            log.error(
              { err, booking_id: begun.booking_id },
              "hyperlocal: cancel after price change failed, needs the ops desk",
            ),
          );
        sum.failed += 1;
        if (r["result"] !== "fallback") return;
        continue;
      }
      return; // cancel_requested or already: the cancel pass takes it from here
    } catch (err) {
      const code: BookFailure = err instanceof ProviderTimeout ? "timeout" : "provider_error";
      if (err instanceof ProviderNotConfigured)
        log.warn({ provider: begun.provider }, "hyperlocal: provider not configured");
      else log.error({ err, booking_id: begun.booking_id }, "hyperlocal: booking call failed");
      const r = await fail(code);
      if (r?.["result"] !== "fallback") return;
    }
  }
}

async function cancelPass(
  db: Db,
  providers: HyperlocalRegistry,
  sum: BookingSummary,
  log: Log,
): Promise<void> {
  const list =
    ((await one(db, `select logistics.bookings_to_cancel(20) as r`, [])) as unknown as Array<{
      booking_id: string;
      external_id: string | null;
      provider: string;
      shipment_id: string;
      rebook: boolean;
    }>) ?? [];
  for (const b of Array.isArray(list) ? list : []) {
    try {
      const provider = providers.get(b.provider);
      const ok = b.external_id && provider ? (await provider.cancel(b.external_id)).ok : false;
      const r = await one(db, `select logistics.booking_cancel_done($1::uuid, $2::boolean) as r`, [
        b.booking_id,
        ok,
      ]);
      if (r?.["result"] === "cancelled") {
        sum.cancelled += 1;
        if (b.rebook) await bookOne(db, providers, b.shipment_id, true, sum, log);
      }
    } catch (err) {
      sum.errors += 1;
      log.error(
        { err, booking_id: b.booking_id },
        "hyperlocal: cancel failed, will retry next pass",
      );
    }
  }
}

async function stalePass(
  db: Db,
  providers: HyperlocalRegistry,
  sum: BookingSummary,
  log: Log,
): Promise<void> {
  const list = (await one(
    db,
    `select logistics.requested_bookings_stale(20) as r`,
    [],
  )) as unknown as Array<{ booking_id: string; idempotency_key: string; provider: string }>;
  for (const b of Array.isArray(list) ? list : []) {
    try {
      const provider: HyperlocalProvider | undefined = providers.get(b.provider);
      const found = provider?.capabilities.lookupByReference
        ? await provider.lookup(b.idempotency_key)
        : null;
      if (found) {
        await one(
          db,
          `select logistics.booking_result($1::uuid, 'booked', null, $2, $3::bigint) as r`,
          [b.booking_id, found.externalId, found.farePaise],
        );
        sum.recovered += 1;
      } else {
        // the partner may still hold a booking we cannot see: the ops desk sees partner_unavailable and the booking marked timeout
        log.warn(
          { booking_id: b.booking_id, provider: b.provider },
          "hyperlocal: booking in requested timed out, possible unseen booking at the partner",
        );
        await one(
          db,
          `select logistics.booking_result($1::uuid, 'failed', null, null, null, null, 'timeout') as r`,
          [b.booking_id],
        );
        sum.failed += 1;
      }
    } catch (err) {
      sum.errors += 1;
      log.error({ err, booking_id: b.booking_id }, "hyperlocal: stale booking recovery failed");
    }
  }
}

export async function runBookingPass(
  providers: HyperlocalRegistry,
  opts: { pool?: PoolLike; log?: Log } = {},
): Promise<BookingSummary | null> {
  const pool = opts.pool ?? (getPool() as unknown as PoolLike);
  const log = opts.log ?? logger;
  const sum: BookingSummary = {
    booked: 0,
    failed: 0,
    unavailable: 0,
    cancelled: 0,
    recovered: 0,
    errors: 0,
  };
  const client = await pool.connect();
  try {
    const got = await client.query(`select pg_try_advisory_lock($1) as ok`, [LOCK_KEY]);
    if (!got.rows[0]?.ok) return null; // another worker is running this pass
    try {
      await stalePass(client, providers, sum, log);
      await cancelPass(client, providers, sum, log);
      const list = (await one(
        client,
        `select logistics.shipments_to_book(20) as r`,
        [],
      )) as unknown as Array<{ shipment_id: string; rebook: boolean }>;
      for (const s of Array.isArray(list) ? list : []) {
        try {
          await bookOne(client, providers, s.shipment_id, s.rebook, sum, log);
        } catch (err) {
          sum.errors += 1;
          log.error(
            { err, shipment_id: s.shipment_id },
            "hyperlocal: booking pass failed for a shipment",
          );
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

export function startBookingJob(providers: HyperlocalRegistry, intervalMs = 5000): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      await runBookingPass(providers);
    } catch (err) {
      logger.error({ err }, "hyperlocal booking job: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
