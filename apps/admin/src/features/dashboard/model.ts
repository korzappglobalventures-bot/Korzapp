import type { Trend } from "./trend/schema";

/** Pure rules for the admin home screen: comparing periods, rates, sparklines and waiting times. No React here. */

export interface Totals {
  orders: number;
  salesPaise: number;
}

/** How a number moved against the previous period of the same length. */
export type Change =
  | { kind: "delta"; direction: "up" | "down" | "flat"; amount: number; unit: "percent" | "points" }
  /** There was nothing in the previous period and there is something now: a percentage would be infinite. */
  | { kind: "new" }
  /** No earlier period to compare with (the server reads at most 90 days, so a 90-day view has none). */
  | { kind: "unavailable" };

export type Tone = "good" | "bad" | "neutral";

const round1 = (n: number) => Math.round(n * 10) / 10;

function directionOf(current: number, previous: number, amount: number): "up" | "down" | "flat" {
  if (amount === 0) return "flat";
  return current > previous ? "up" : "down";
}

export function percentChange(current: number, previous: number | null): Change {
  if (previous === null) return { kind: "unavailable" };
  if (previous <= 0) {
    return current > 0
      ? { kind: "new" }
      : { kind: "delta", direction: "flat", amount: 0, unit: "percent" };
  }
  const amount = round1(Math.abs(((current - previous) / previous) * 100));
  return {
    kind: "delta",
    direction: directionOf(current, previous, amount),
    amount,
    unit: "percent",
  };
}

/** Change of a rate in percentage points ("+1.2 pt"). Either side unknown: nothing to compare. */
export function pointChange(current: number | null, previous: number | null): Change {
  if (current === null || previous === null) return { kind: "unavailable" };
  const amount = round1(Math.abs(current - previous));
  return {
    kind: "delta",
    direction: directionOf(current, previous, amount),
    amount,
    unit: "points",
  };
}

/**
 * The window before the current one, from two reads of admin_ops_trend: the current window and a window twice as
 * long (its total minus the current total is the earlier half). The server caps a window at 90 days, so for 90 days
 * there is no second read and the answer is null (never a guess). Totals never go below zero if the two reads
 * disagree by a late order.
 */
export function previousTotals(current: Trend, doubled: Trend | null | undefined): Totals | null {
  if (!doubled) return null;
  return {
    orders: Math.max(0, doubled.total_orders - current.total_orders),
    salesPaise: Math.max(0, doubled.total_sales_paise - current.total_sales_paise),
  };
}

export function subtractStatus(
  all: Record<string, number>,
  part: Record<string, number>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(all)) out[k] = Math.max(0, v - (part[k] ?? 0));
  return out;
}

/** Shipments that never reached a paid order are not "placed": they stay out of the cancellation rate. */
const UNPAID = new Set(["pending_payment", "payment_failed"]);

/** Cancelled shipments as a percent of placed shipments, or null when none were placed. */
export function cancellationRate(status: Record<string, number>): number | null {
  let placed = 0;
  for (const [k, v] of Object.entries(status)) if (!UNPAID.has(k)) placed += v;
  if (placed <= 0) return null;
  return ((status["cancelled"] ?? 0) / placed) * 100;
}

/** Average order value in paise, rounded to a whole paisa; null for no orders (never "0" and never NaN). */
export function averageOrderValue(salesPaise: number, orders: number): number | null {
  return orders > 0 ? Math.round(salesPaise / orders) : null;
}

/** Whether a move is good news. A cancellation rate going up is bad; sales going up is good; no change is neutral. */
export function toneOf(change: Change, higherIsBetter: boolean): Tone {
  if (change.kind !== "delta" || change.direction === "flat") return "neutral";
  const up = change.direction === "up";
  return up === higherIsBetter ? "good" : "bad";
}

export interface Spark {
  line: string;
  area: string;
  endX: number;
  endY: number;
}

/**
 * An SVG line and area for a small trend, in a `width` x `height` box. Missing days (null) are skipped, not drawn as
 * zero. Fewer than two real points: nothing to draw (null). A flat series is a straight line in the middle.
 */
export function sparkline(
  values: readonly (number | null)[],
  width = 100,
  height = 28,
  pad = 3,
): Spark | null {
  const pts: { i: number; v: number }[] = [];
  values.forEach((v, i) => {
    if (v !== null && Number.isFinite(v)) pts.push({ i, v });
  });
  if (pts.length < 2) return null;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const span = hi - lo;
  const last = Math.max(1, values.length - 1);
  const xy = pts.map((p) => ({
    x: (p.i / last) * width,
    y: span === 0 ? height / 2 : height - pad - ((p.v - lo) / span) * (height - pad * 2),
  }));
  const line = xy
    .map((p, k) => `${k === 0 ? "M" : "L"}${p.x.toFixed(2)},${p.y.toFixed(1)}`)
    .join(" ");
  const first = xy[0]!;
  const end = xy[xy.length - 1]!;
  return {
    line,
    area: `${line} L${end.x.toFixed(2)},${height} L${first.x.toFixed(2)},${height} Z`,
    endX: end.x,
    endY: end.y,
  };
}

/** A round top for a chart axis: 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8 or 10 times a power of ten. Zero or less gives 1. */
export function axisMax(max: number, wholeNumbers = false): number {
  if (!(max > 0)) return 1;
  if (wholeNumbers && max <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const f of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    const top = f * p;
    if (top >= max) return wholeNumbers ? Math.max(4, Math.ceil(top / 4) * 4) : top;
  }
  return max;
}

/** The instant of an ISO string, or null when it is missing or not a date (a bad row must not break the page). */
export function toTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

export function hoursSince(
  iso: string | null | undefined,
  now: number = Date.now(),
): number | null {
  const t = toTime(iso);
  return t === null ? null : Math.max(0, (now - t) / 3_600_000);
}

/** The earliest valid instant among these, as an ISO string; null when none is valid. */
export function earliest(isos: readonly (string | null | undefined)[]): string | null {
  let best: number | null = null;
  for (const iso of isos) {
    const t = toTime(iso);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best === null ? null : new Date(best).toISOString();
}

/** "12" or "12+": queues return pages, not totals, so more pages means "at least". */
export function countLabel(n: number, more: boolean): string {
  return more ? `${n}+` : String(n);
}

export interface WaitingSortable {
  since: string;
}

/** Oldest waiting first, invalid dates last, capped. Stable for equal times. */
export function oldestFirst<T extends WaitingSortable>(items: readonly T[], limit: number): T[] {
  return items
    .map((item, index) => ({ item, index, t: toTime(item.since) }))
    .sort((a, b) => {
      if (a.t === null && b.t === null) return a.index - b.index;
      if (a.t === null) return 1;
      if (b.t === null) return -1;
      return a.t - b.t || a.index - b.index;
    })
    .slice(0, limit)
    .map((x) => x.item);
}
