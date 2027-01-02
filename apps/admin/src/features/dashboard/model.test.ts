import { describe, expect, it } from "vitest";
import {
  averageOrderValue,
  axisMax,
  cancellationRate,
  countLabel,
  earliest,
  hoursSince,
  oldestFirst,
  percentChange,
  pointChange,
  previousTotals,
  sparkline,
  subtractStatus,
  toneOf,
} from "./model";
import type { Trend } from "./trend/schema";

const trend = (orders: number, sales: number): Trend => ({
  from: "2026-12-01",
  to: "2026-12-30",
  days: [],
  status: {},
  top_sellers: [],
  total_orders: orders,
  total_sales_paise: sales,
});

describe("percentChange", () => {
  it("measures up, down and no change to one decimal", () => {
    expect(percentChange(112, 100)).toEqual({
      kind: "delta",
      direction: "up",
      amount: 12,
      unit: "percent",
    });
    expect(percentChange(75, 100)).toEqual({
      kind: "delta",
      direction: "down",
      amount: 25,
      unit: "percent",
    });
    expect(percentChange(100, 100)).toEqual({
      kind: "delta",
      direction: "flat",
      amount: 0,
      unit: "percent",
    });
    expect(percentChange(10001, 10000)).toEqual({
      kind: "delta",
      direction: "flat",
      amount: 0,
      unit: "percent",
    });
  });
  it("never divides by zero: new activity is its own case, zero to zero is no change", () => {
    expect(percentChange(5, 0)).toEqual({ kind: "new" });
    expect(percentChange(0, 0)).toEqual({
      kind: "delta",
      direction: "flat",
      amount: 0,
      unit: "percent",
    });
  });
  it("says there is nothing to compare with when the earlier period is unknown", () => {
    expect(percentChange(5, null)).toEqual({ kind: "unavailable" });
  });
});

describe("pointChange", () => {
  it("compares two rates in points and is unavailable if either is unknown", () => {
    expect(pointChange(4.5, 5.3)).toEqual({
      kind: "delta",
      direction: "down",
      amount: 0.8,
      unit: "points",
    });
    expect(pointChange(null, 5)).toEqual({ kind: "unavailable" });
    expect(pointChange(5, null)).toEqual({ kind: "unavailable" });
  });
});

describe("previousTotals", () => {
  it("is the doubled window minus the current one", () => {
    expect(previousTotals(trend(88, 5_900_000), trend(160, 10_000_000))).toEqual({
      orders: 72,
      salesPaise: 4_100_000,
    });
  });
  it("is null with no second read (a 90-day window) and never negative", () => {
    expect(previousTotals(trend(1, 1), undefined)).toBeNull();
    expect(previousTotals(trend(1, 1), null)).toBeNull();
    expect(previousTotals(trend(9, 900), trend(7, 700))).toEqual({ orders: 0, salesPaise: 0 });
  });
});

describe("cancellationRate", () => {
  it("is cancelled over placed shipments and leaves unpaid ones out", () => {
    expect(
      cancellationRate({ delivered: 50, cancelled: 5, pending_payment: 40, payment_failed: 9 }),
    ).toBeCloseTo((5 / 55) * 100);
  });
  it("is null when nothing was placed", () => {
    expect(cancellationRate({})).toBeNull();
    expect(cancellationRate({ pending_payment: 3 })).toBeNull();
  });
  it("is zero when nothing was cancelled", () => {
    expect(cancellationRate({ delivered: 4 })).toBe(0);
  });
});

describe("subtractStatus", () => {
  it("subtracts per status and never goes below zero", () => {
    expect(subtractStatus({ delivered: 10, cancelled: 2 }, { delivered: 4, cancelled: 3 })).toEqual(
      {
        delivered: 6,
        cancelled: 0,
      },
    );
  });
});

describe("averageOrderValue", () => {
  it("rounds to a paisa and is null for no orders", () => {
    expect(averageOrderValue(1000, 3)).toBe(333);
    expect(averageOrderValue(1000, 0)).toBeNull();
  });
});

describe("toneOf", () => {
  it("reads a move against what good means for that number", () => {
    const up = percentChange(120, 100);
    const down = percentChange(80, 100);
    expect(toneOf(up, true)).toBe("good");
    expect(toneOf(down, true)).toBe("bad");
    expect(toneOf(up, false)).toBe("bad");
    expect(toneOf(down, false)).toBe("good");
    expect(toneOf(percentChange(100, 100), true)).toBe("neutral");
    expect(toneOf({ kind: "new" }, true)).toBe("neutral");
    expect(toneOf({ kind: "unavailable" }, false)).toBe("neutral");
  });
});

describe("sparkline", () => {
  it("draws nothing for fewer than two real points", () => {
    expect(sparkline([])).toBeNull();
    expect(sparkline([3])).toBeNull();
    expect(sparkline([null, 3, null])).toBeNull();
  });
  it("puts the highest value at the top and the lowest at the bottom, inside the box", () => {
    const s = sparkline([0, 10, 5], 100, 28, 3)!;
    expect(s.line.startsWith("M0.00,25.0")).toBe(true);
    expect(s.line).toContain("L50.00,3.0");
    expect(s.endX).toBe(100);
    expect(s.area.endsWith("Z")).toBe(true);
  });
  it("skips missing days instead of plotting them as zero", () => {
    const s = sparkline([5, null, 5, 7])!;
    expect(s.line.split("L").length).toBe(3); // three real points: M + two L
  });
  it("draws a flat series as a straight middle line", () => {
    const s = sparkline([4, 4, 4], 100, 28)!;
    expect(s.line).toBe("M0.00,14.0 L50.00,14.0 L100.00,14.0");
  });
});

describe("axisMax", () => {
  it("rounds up to a tidy top", () => {
    expect(axisMax(3575)).toBe(4000);
    expect(axisMax(16000)).toBe(20000);
    expect(axisMax(1)).toBe(1);
  });
  it("keeps whole-number axes in steps of four, and survives zero", () => {
    expect(axisMax(7, true) % 4).toBe(0);
    expect(axisMax(3, true)).toBe(4);
    expect(axisMax(0)).toBe(1);
    expect(axisMax(0, true)).toBe(1);
  });
});

describe("waiting helpers", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  it("counts hours since an instant and ignores bad dates", () => {
    expect(hoursSince("2027-01-02T00:00:00Z", now)).toBe(12);
    expect(hoursSince("2027-01-03T00:00:00Z", now)).toBe(0);
    expect(hoursSince("not a date", now)).toBeNull();
    expect(hoursSince(undefined, now)).toBeNull();
  });
  it("finds the earliest valid instant", () => {
    expect(earliest(["2027-01-02T00:00:00Z", "junk", null, "2026-12-30T00:00:00Z"])).toBe(
      "2026-12-30T00:00:00.000Z",
    );
    expect(earliest([null, "junk"])).toBeNull();
  });
  it("labels a partial count with a plus", () => {
    expect(countLabel(5, true)).toBe("5+");
    expect(countLabel(5, false)).toBe("5");
  });
  it("sorts oldest first, puts bad dates last and caps the list", () => {
    const rows = [
      { id: "c", since: "2027-01-01T00:00:00Z" },
      { id: "x", since: "junk" },
      { id: "a", since: "2026-12-20T00:00:00Z" },
      { id: "b", since: "2026-12-25T00:00:00Z" },
    ];
    expect(oldestFirst(rows, 3).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(oldestFirst(rows, 10).map((r) => r.id)).toEqual(["a", "b", "c", "x"]);
  });
});
