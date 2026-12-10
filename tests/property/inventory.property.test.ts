// Property P2: concurrent reserves never take stock below zero (docs/PHASES.md 5.3 Tests row, docs/05-system-design.md
// section 21, supabase/migrations/0009_inventory.sql). Runs against a real Postgres, see tests/property/README.md.
//
// Each run creates ONE committed fixture (random sku/location/seller ids; inventory.stock has no cross-schema FKs) through
// inventory.receive_stock, then fires the calls concurrently from a pool of separate connections (autocommit each, like the
// real callers). Holds last 60 minutes so the pg_cron sweeper can not expire them mid-run; afterAll releases every hold.
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPool,
  fcParams,
  loadPropertyDbConfig,
  type PoolLike,
  type PropertyDbConfig,
} from "./support/db";

const config = loadPropertyDbConfig();
const NUM_RUNS = 15;
const HOLD_MINUTES = 60;
const ACTOR = "00000000-0000-7000-8000-0000000000f1";

interface Fixture {
  sku: string;
  location: string;
  seller: string;
  onHand: number;
}
type Outcome =
  { ok: true; qty: number; reservationId: string } | { ok: false; qty: number; error: string };

describe.skipIf(config === null)(
  "inventory property: concurrent reserves never go below zero",
  () => {
    let pool: PoolLike;
    let cfg: PropertyDbConfig;
    const fixtures: Fixture[] = [];

    beforeAll(() => {
      if (config === null) throw new Error("unreachable: suite is skipped without config");
      cfg = config;
      pool = createPool(cfg);
    });

    afterAll(async () => {
      // Give every hold back. The stock row, its stock_movement 'receive' row and the (released) reservations remain:
      // stock_movement is append-only and reservations/stock reference it. See README "Residue".
      for (const f of fixtures) {
        const held = await pool.query<{ id: string }>(
          `select id::text as id from inventory.reservation
          where sku_id = $1::uuid and location_id = $2::uuid and status = 'held'`,
          [f.sku, f.location],
        );
        for (const r of held.rows) await pool.query("select inventory.release($1::uuid)", [r.id]);
      }
      await pool?.end();
    }, 120_000);

    async function newFixture(onHand: number): Promise<Fixture> {
      const f: Fixture = {
        sku: randomUUID(),
        location: randomUUID(),
        seller: randomUUID(),
        onHand,
      };
      fixtures.push(f);
      await pool.query(
        `select inventory.receive_stock($1::uuid, $2::uuid, $3::uuid, $4::int, $5::uuid, 'property'::text, null::uuid)`,
        [f.sku, f.location, f.seller, f.onHand, ACTOR],
      );
      return f;
    }

    async function reserve(f: Fixture, qty: number): Promise<Outcome> {
      try {
        const res = await pool.query<{ out: Array<{ reservation_id: string }> }>(
          `select inventory.reserve($1::text, null::uuid, $2::jsonb, $3::int) as out`,
          [
            `property:inv:${randomUUID()}`,
            JSON.stringify([{ sku_id: f.sku, location_id: f.location, qty }]),
            HOLD_MINUTES,
          ],
        );
        const id = res.rows[0]?.out[0]?.reservation_id;
        if (id === undefined) throw new Error("reserve returned no reservation id");
        return { ok: true, qty, reservationId: id };
      } catch (err) {
        return { ok: false, qty, error: err instanceof Error ? err.message : String(err) };
      }
    }

    async function snapshot(
      f: Fixture,
    ): Promise<{ onHand: number; reserved: number; heldQty: number }> {
      const res = await pool.query<{ on_hand: number; reserved: number; held: number }>(
        `select s.on_hand, s.reserved,
              (select coalesce(sum(r.qty), 0)::int from inventory.reservation r
                where r.sku_id = s.sku_id and r.location_id = s.location_id
                  and r.status in ('held', 'committed')) as held
         from inventory.stock s where s.sku_id = $1::uuid and s.location_id = $2::uuid`,
        [f.sku, f.location],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error("stock fixture row missing");
      return { onHand: row.on_hand, reserved: row.reserved, heldQty: row.held };
    }

    function expectInvariants(
      s: { onHand: number; reserved: number; heldQty: number },
      f: Fixture,
    ): void {
      expect(s.onHand).toBe(f.onHand); // reserve/release never touch on_hand
      expect(s.reserved).toBeGreaterThanOrEqual(0);
      expect(s.reserved).toBeLessThanOrEqual(s.onHand);
      expect(s.onHand - s.reserved).toBeGreaterThanOrEqual(0); // never below zero
      expect(s.heldQty).toBe(s.reserved); // stock.reserved == sum of live reservations
    }

    it("M concurrent reserves: reserved <= on_hand, reserved == sum(held), every failure is out_of_stock and was unavoidable", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 30 }),
          fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 2, maxLength: 40 }),
          async (onHand, qtys) => {
            const f = await newFixture(onHand);
            const outcomes = await Promise.all(qtys.map((q) => reserve(f, q)));

            const unexpected = outcomes.filter((o) => !o.ok && o.error !== "out_of_stock");
            expect(unexpected).toEqual([]); // no deadlock, no CHECK violation, no other error

            const s = await snapshot(f);
            expectInvariants(s, f);
            const granted = outcomes.reduce((sum, o) => (o.ok ? sum + o.qty : sum), 0);
            expect(s.reserved).toBe(granted); // exactly what succeeded is reserved
            // Availability only shrinks in a reserve-only run, so a request that failed must still not fit at the end.
            const available = f.onHand - s.reserved;
            for (const o of outcomes) if (!o.ok) expect(o.qty).toBeGreaterThan(available);
          },
        ),
        fcParams(cfg, NUM_RUNS),
      );
    }, 180_000);

    it("concurrent reserve + release mix keeps 0 <= reserved <= on_hand and reserved == sum(held)", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 1, max: 30 }),
          fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 1, maxLength: 6 }),
          fc.array(
            fc.oneof(
              fc.record({
                kind: fc.constant("reserve" as const),
                qty: fc.integer({ min: 1, max: 5 }),
              }),
              fc.record({ kind: fc.constant("release" as const), pick: fc.nat() }),
            ),
            { minLength: 2, maxLength: 40 },
          ),
          async (onHand, preQtys, ops) => {
            const f = await newFixture(onHand);
            // pre-existing holds (sequential, so the starting state is known); some may not fit when on_hand is small
            const pre: string[] = [];
            for (const q of preQtys) {
              const o = await reserve(f, q);
              if (o.ok) pre.push(o.reservationId);
              else expect(o.error).toBe("out_of_stock");
            }

            const results = await Promise.all(
              ops.map(async (op): Promise<Outcome | { release: boolean | null }> => {
                if (op.kind === "reserve") return reserve(f, op.qty);
                const target = pre[op.pick % Math.max(pre.length, 1)];
                if (target === undefined) return { release: null }; // nothing to release
                const res = await pool.query<{ released: boolean }>(
                  "select inventory.release($1::uuid) as released",
                  [target],
                );
                return { release: res.rows[0]?.released ?? null };
              }),
            );

            for (const r of results) {
              if ("ok" in r && !r.ok) expect(r.error).toBe("out_of_stock");
            }
            expectInvariants(await snapshot(f), f);
          },
        ),
        fcParams(cfg, NUM_RUNS),
      );
    }, 180_000);
  },
);
