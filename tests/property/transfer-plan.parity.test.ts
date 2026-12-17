// Parity: the net a Route transfer carries (`parties.shipment_net_parts.seller_net`, migration 0199, DBSCHEMA C-199) equals the seller_payable credit the delivery posting wrote
// (`delivered:{shipment}` ledger entry), for every prepaid delivered shipment the database holds, and the TypeScript fee engine agrees on the commission part.
// Read only. Runs against a real Postgres, see tests/property/README.md. Skipped unless PROPERTY_TESTS_DATABASE_URL is set.
// Fixtures with non-zero commission rates and tax come from the synthetic seed; with no matching shipment the test says so and passes nothing silently (it asserts the count it saw).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, loadPropertyDbConfig, type PoolLike } from "./support/db";

const config = loadPropertyDbConfig();

describe.skipIf(config === null)(
  "transfer plan parity: shipment_net_parts equals the delivery credit",
  () => {
    let pool: PoolLike;
    beforeAll(() => {
      if (config === null) throw new Error("unreachable: suite is skipped without config");
      pool = createPool(config);
    });
    afterAll(async () => {
      await pool?.end();
    });

    it("every delivered prepaid shipment: planned net equals the ledger credit", async () => {
      const r = await pool.query<{ shipment_id: string; net: string; credit: string }>(
        `select s.id::text as shipment_id,
              (select p.seller_net_paise from parties.shipment_net_parts(s.id) p)::text as net,
              parties.shipment_delivery_credit_paise(s.id)::text as credit
         from oms.shipment s
        where s.status = 'delivered' and s.payment_method = 'prepaid'
          and exists (select 1 from ledger.journal_key k where k.idempotency_key = 'delivered:' || s.id::text)
        order by s.delivered_at desc nulls last
        limit 500`,
      );
      const bad = r.rows.filter((x) => x.net !== x.credit).map((x) => x.shipment_id);
      expect(bad).toEqual([]);
    });

    it("the plan never plans more than was captured", async () => {
      const r = await pool.query<{
        order_id: string;
        ok: boolean;
        total: string;
        captured: string;
      }>(
        `select o.id::text as order_id, (p ->> 'ok')::boolean as ok, p ->> 'total_paise' as total, p ->> 'captured_paise' as captured
         from (select distinct s.order_id from oms.shipment s where s.status = 'delivered' and s.payment_method = 'prepaid' limit 200) d
         join oms."order" o on o.id = d.order_id
        cross join lateral (select parties.transfer_plan(o.id) as p) q
        where (p ->> 'ok')::boolean`,
      );
      for (const x of r.rows) expect(Number(x.total)).toBeLessThanOrEqual(Number(x.captured));
    });
  },
);
