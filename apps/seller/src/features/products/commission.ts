import { useEffect, useState } from "react";
import { z } from "zod";

/** Typing pause before the advisory quote is asked for. */
export const QUOTE_DEBOUNCE_MS = 400;

/** The server's answer for a pending rate change (migration 0130): null when there is none. */
const upcomingSchema = z.object({ rate_bps: z.number().int(), from: z.string() }).nullable();

export const commissionQuoteSchema = z.object({
  rate_bps: z.number().int(),
  rate_scope: z.string().nullable().optional(),
  qty: z.number().int(),
  base_paise: z.number().int(),
  commission_paise: z.number().int(),
  take_home_paise: z.number().int(),
  upcoming: upcomingSchema.optional().default(null),
  not_included: z.array(z.string()).optional(),
});
export type CommissionQuote = z.infer<typeof commissionQuoteSchema>;

export const commissionRatesSchema = z.object({
  items: z.array(
    z.object({
      product_id: z.string(),
      rate_bps: z.number().int().nullable(),
      rate_scope: z.string().nullable().optional(),
      upcoming: upcomingSchema.optional().default(null),
    }),
  ),
});
export type CommissionRates = z.infer<typeof commissionRatesSchema>;

/** 100 -> "1", 150 -> "1.5", 125 -> "1.25", 0 -> "0". Integers only, no floats. */
export function formatBps(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const frac = Math.abs(bps % 100);
  if (frac === 0) return String(whole);
  const digits = String(frac).padStart(2, "0").replace(/0+$/, "");
  return `${whole}.${digits}`;
}

/** The quote is only asked for when the price is at least 1 paise and the server can tell the category (a product or a category). */
export function shouldQuote(a: {
  pricePaise: number | null;
  productId?: string | null;
  categoryId?: string | null;
}): boolean {
  return (
    a.pricePaise !== null &&
    Number.isSafeInteger(a.pricePaise) &&
    a.pricePaise >= 1 &&
    a.pricePaise <= 10_000_000_000 &&
    Boolean(a.productId || a.categoryId)
  );
}

/** Commission at another rate, floored like the server's rule (base x bps / 10000). An estimate for the "after the change" line. */
export function commissionAt(basePaise: number, bps: number): number {
  return Math.floor((basePaise * bps) / 10_000);
}

/** The value, but only after it has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms: number = QUOTE_DEBOUNCE_MS): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return out;
}
