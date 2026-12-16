import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  bpsToPercentText,
  commissionPaise,
  FeeEngineRangeError,
  MAX_BASE_PAISE,
  MAX_QTY,
  MAX_RATE_BPS,
  percentTextToBps,
  quoteCommission,
} from "./index";

// The same fixtures the pgTAP file pricing/002 asserts for pricing.commission_paise (section B). tests/property/commission.parity.test.ts runs them
// (and random cases) against a real database.
export const FIXTURES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 100, 0],
  [99, 100, 0],
  [100, 100, 1],
  [150, 100, 1],
  [100000, 800, 8000],
  [10_000_000_000, 5000, 5_000_000_000],
  [12345, 0, 0],
  [10_000_000_000 * 10_000, 5000, 50_000_000_000_000],
  [99999, 5000, 49999],
];

describe("commissionPaise", () => {
  it.each(FIXTURES)("floor(%i x %i / 10000) = %i", (base, bps, want) => {
    expect(commissionPaise(base, bps)).toBe(want);
  });

  it("refuses what the server refuses", () => {
    expect(() => commissionPaise(-1, 100)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(1.5, 100)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(100, 5001)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(100, -1)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(100, 1.5)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(Number.NaN, 100)).toThrow(FeeEngineRangeError);
    expect(() => commissionPaise(MAX_BASE_PAISE * MAX_QTY + 1, 100)).toThrow(FeeEngineRangeError);
  });

  it("is the exact floor for any base and rate (checked in BigInt, where a double would round)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MAX_BASE_PAISE * MAX_QTY }),
        fc.integer({ min: 0, max: MAX_RATE_BPS }),
        (base, bps) => {
          const c = BigInt(commissionPaise(base, bps));
          const exact = BigInt(base) * BigInt(bps);
          expect(c * 10_000n <= exact).toBe(true);
          expect(exact < (c + 1n) * 10_000n).toBe(true);
          expect(c <= BigInt(base)).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("never falls when the base or the rate rises", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000_000 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 4999 }),
        (base, extra, bps) => {
          expect(commissionPaise(base + extra, bps)).toBeGreaterThanOrEqual(
            commissionPaise(base, bps),
          );
          expect(commissionPaise(base, bps + 1)).toBeGreaterThanOrEqual(commissionPaise(base, bps));
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe("quoteCommission", () => {
  it("PRD 6.3: 3 x 1,000.00 at 3% is 90.00 and 2,910.00 is left", () => {
    expect(quoteCommission({ pricePaise: 100000, qty: 3, bps: 300 })).toEqual({
      basePaise: 300000,
      commissionPaise: 9000,
      takeHomePaise: 291000,
    });
  });
  it("commission plus take-home is always the base", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: MAX_BASE_PAISE }),
        fc.integer({ min: 1, max: MAX_QTY }),
        fc.integer({ min: 0, max: MAX_RATE_BPS }),
        (pricePaise, qty, bps) => {
          const q = quoteCommission({ pricePaise, qty, bps });
          expect(q.commissionPaise + q.takeHomePaise).toBe(q.basePaise);
          expect(q.basePaise).toBe(pricePaise * qty);
        },
      ),
      { numRuns: 300 },
    );
  });
  it("uses the server bounds: price 1..1e10, qty 1..10000, one unit by default", () => {
    expect(quoteCommission({ pricePaise: 5000, bps: 100 }).basePaise).toBe(5000);
    expect(() => quoteCommission({ pricePaise: 0, bps: 100 })).toThrow(FeeEngineRangeError);
    expect(() => quoteCommission({ pricePaise: MAX_BASE_PAISE + 1, bps: 100 })).toThrow(
      FeeEngineRangeError,
    );
    expect(() => quoteCommission({ pricePaise: 100, qty: 0, bps: 100 })).toThrow(
      FeeEngineRangeError,
    );
    expect(() => quoteCommission({ pricePaise: 100, qty: MAX_QTY + 1, bps: 100 })).toThrow(
      FeeEngineRangeError,
    );
  });
});

describe("percent text", () => {
  it.each([
    [0, "0"],
    [100, "1"],
    [150, "1.5"],
    [125, "1.25"],
    [5, "0.05"],
    [5000, "50"],
  ])("%i bps is %s percent", (bps, text) => {
    expect(bpsToPercentText(bps)).toBe(text);
  });
  it("reads what a person types, and only that", () => {
    expect(percentTextToBps("2.5")).toBe(250);
    expect(percentTextToBps("0.05")).toBe(5);
    expect(percentTextToBps("50")).toBe(5000);
    expect(percentTextToBps("50.01")).toBeNull();
    expect(percentTextToBps("1.234")).toBeNull();
    expect(percentTextToBps("")).toBeNull();
    expect(percentTextToBps("-1")).toBeNull();
    expect(percentTextToBps("1e2")).toBeNull();
  });
  it("round-trips every rate", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_RATE_BPS }), (bps) => {
        expect(percentTextToBps(bpsToPercentText(bps))).toBe(bps);
      }),
      { numRuns: 300 },
    );
  });
});
