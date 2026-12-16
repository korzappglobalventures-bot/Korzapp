// The commission rule, in TypeScript. It MUST give the same paise as `pricing.commission_paise` in Postgres (migration 0130, DBSCHEMA C-134):
// floor(base x bps / 10000) by default, or half-up ((base x bps + 5000) / 10000) when the order was placed under that mode (migration 0143, C-143); integers only. Money is integer paise, rates are basis points (100 bps = 1%). The server is the source of truth;
// this exists so a seller screen can show "what would I get at this rate" without a round trip. tests/property/commission.parity.test.ts checks
// both sides against each other on a real database. GST, TCS, TDS and delivery are NOT part of it [VERIFY - CA].
//
// The mode is stored on each order item when it is placed (`oms.order_item.commission_rounding`), and `api.commission_quote` says which one is in force today.
// Half-up is on only after an approved config row `commission.rounding` exists (PHASES section 15 #70); until then every quote is floor.

/** The largest base the server accepts (1e10 paise = 10 crore rupees); with the largest rate the product still fits an integer in Postgres. */
export const MAX_BASE_PAISE = 10_000_000_000;
/** The highest rate a row may carry (50%). */
export const MAX_RATE_BPS = 5000;
/** The most units in one calculator line (same bound as `api.commission_quote`). */
export const MAX_QTY = 10_000;

/** How the fraction of a paisa is dealt with. `floor` is the original rule; `half_up` rounds .5 and above up (PRD 6.2.7). */
export type RoundingMode = "floor" | "half_up";

export class FeeEngineRangeError extends RangeError {}

function isInt(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n);
}

/** floor(base x bps / 10000), or half-up with `mode = "half_up"`. Throws FeeEngineRangeError for a negative or fractional base, a base above 1e14 (qty x price), or a rate outside 0..5000. */
export function commissionPaise(
  basePaise: number,
  bps: number,
  mode: RoundingMode = "floor",
): number {
  if (mode !== "floor" && mode !== "half_up")
    throw new FeeEngineRangeError("unknown rounding mode");
  if (!isInt(basePaise) || basePaise < 0 || basePaise > MAX_BASE_PAISE * MAX_QTY) {
    throw new FeeEngineRangeError("base must be a whole number of paise between 0 and 1e14");
  }
  if (!isInt(bps) || bps < 0 || bps > MAX_RATE_BPS) {
    throw new FeeEngineRangeError("rate must be a whole number of basis points between 0 and 5000");
  }
  // BigInt: base (up to 1e14) x bps (up to 5000) is above 2^53, so a plain number product could round.
  const product = BigInt(basePaise) * BigInt(bps);
  return Number((mode === "half_up" ? product + 5_000n : product) / 10_000n);
}

export interface CommissionQuote {
  basePaise: number;
  commissionPaise: number;
  takeHomePaise: number;
}

/** The calculator line: price x qty, the commission on it, and what is left. Same bounds as `api.commission_quote` (price 1..1e10, qty 1..10000). */
export function quoteCommission(args: {
  pricePaise: number;
  qty?: number;
  bps: number;
  mode?: RoundingMode;
}): CommissionQuote {
  const qty = args.qty ?? 1;
  if (!isInt(args.pricePaise) || args.pricePaise < 1 || args.pricePaise > MAX_BASE_PAISE) {
    throw new FeeEngineRangeError("price must be a whole number of paise between 1 and 1e10");
  }
  if (!isInt(qty) || qty < 1 || qty > MAX_QTY) {
    throw new FeeEngineRangeError("quantity must be a whole number between 1 and 10000");
  }
  const basePaise = args.pricePaise * qty;
  const commission = commissionPaise(basePaise, args.bps, args.mode ?? "floor");
  return { basePaise, commissionPaise: commission, takeHomePaise: basePaise - commission };
}

/** 150 -> "1.5", 100 -> "1", 125 -> "1.25". Integer maths, no float. */
export function bpsToPercentText(bps: number): string {
  if (!isInt(bps) || bps < 0 || bps > MAX_RATE_BPS)
    throw new FeeEngineRangeError("rate out of range");
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  return `${whole}.${String(frac).padStart(2, "0").replace(/0$/, "")}`;
}

/** "2.5" -> 250. Returns null for anything that is not a percent with at most two decimals inside 0..50. */
export function percentTextToBps(text: string): number | null {
  const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return bps <= MAX_RATE_BPS ? bps : null;
}
