// Parity: the commission rule in TypeScript (packages/shared/src/fee-engine) gives the same paise as `pricing.commission_paise` in Postgres
// (migrations 0130 and 0143, DBSCHEMA C-134 and C-143), in both rounding modes, for the fixed cases and for random ones. Read only: the function is pure, nothing is written.
// Runs against a real Postgres, see tests/property/README.md. Skipped unless PROPERTY_TESTS_DATABASE_URL is set.
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  commissionPaise,
  MAX_BASE_PAISE,
  MAX_QTY,
  MAX_RATE_BPS,
  type RoundingMode,
} from "../../packages/shared/src/fee-engine/index";
import {
  createPool,
  fcParams,
  loadPropertyDbConfig,
  type PoolLike,
  type PropertyDbConfig,
} from "./support/db";

const config = loadPropertyDbConfig();
const NUM_RUNS = 100;

const FIXTURES: ReadonlyArray<readonly [number, number]> = [
  [0, 100],
  [99, 100],
  [100, 100],
  [150, 100],
  [100000, 800],
  [10_000_000_000, 5000],
  [12345, 0],
  [MAX_BASE_PAISE * MAX_QTY, 5000],
  [99999, 5000],
  [1, 5000],
];

describe.skipIf(config === null)(
  "commission parity: TypeScript and pricing.commission_paise agree",
  () => {
    let pool: PoolLike;
    let cfg: PropertyDbConfig;

    beforeAll(() => {
      if (config === null) throw new Error("unreachable: suite is skipped without config");
      cfg = config;
      pool = createPool(cfg);
    });
    afterAll(async () => {
      await pool?.end();
    });

    async function sql(base: number, bps: number, mode: RoundingMode = "floor"): Promise<string> {
      const r = await pool.query<{ c: string }>(
        "select pricing.commission_paise($1::bigint, $2::int, $3::text)::text as c",
        [base, bps, mode],
      );
      return r.rows[0]!.c;
    }

    it.each(FIXTURES)("fixed case: base %i at %i bps", async (base, bps) => {
      for (const mode of ["floor", "half_up"] as const) {
        expect(await sql(base, bps, mode)).toBe(String(commissionPaise(base, bps, mode)));
      }
    });

    it("random bases and rates agree", async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.integer({ min: 0, max: MAX_BASE_PAISE * MAX_QTY }),
          fc.integer({ min: 0, max: MAX_RATE_BPS }),
          fc.constantFrom<RoundingMode>("floor", "half_up"),
          async (base, bps, mode) => {
            expect(await sql(base, bps, mode)).toBe(String(commissionPaise(base, bps, mode)));
          },
        ),
        fcParams(cfg, NUM_RUNS),
      );
    });

    it("both sides refuse the same inputs", async () => {
      for (const [base, bps] of [
        [-1, 100],
        [100, 5001],
        [100, -1],
      ] as const) {
        await expect(sql(base, bps)).rejects.toThrow(/invalid_input/);
        expect(() => commissionPaise(base, bps)).toThrow();
      }
    });
  },
);
