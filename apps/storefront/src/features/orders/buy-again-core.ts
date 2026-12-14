// Buy again: the pure decisions (no I/O, no server-only imports), so they are unit-tested.
// The Server Action in buy-again.ts does the cart calls; this file decides what to ask for and what to report.

/** Cookie that carries the result from the action to /cart (display only). */
export const BUY_AGAIN_COOKIE = "korza_buy_again";
export const MAX_QTY = 20; // same per-line limit as add_item and the cart_item CHECK [TBD]
const MAX_LISTED = 10;
const MAX_TITLE = 60;

export type OrderLineIn = {
  skuId: string | null;
  title: string;
  variant: string | null;
  qty: number;
  /** What was chosen on a customised line (0080). Such a line is not re-added: the options must be chosen again. */
  customisation?: readonly unknown[];
};
export type Wanted = { skuId: string; title: string; qty: number };

/** Why one item was left out. Each maps to a translated sentence (`orders.buyAgain.reason.*`). */
export const SKIP_REASONS = [
  "unavailable",
  "out_of_stock",
  "cart_full",
  "try_again",
  "customised",
  "error",
] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export type Skipped = { title: string; reason: SkipReason };

export type BuyAgainNote = {
  /** Distinct items that are now in the cart because of this action. */
  added: number;
  skipped: Skipped[];
  /** Added with a smaller quantity than the order had (the per-item limit). */
  capped: string[];
  /** Added, but the live price differs from the one in the cart line. */
  priceChanged: string[];
  /** Where the items came from; only changes the wording of the notice. Absent = a past order. */
  source?: "wishlist";
};

const clip = (s: string) => (s.length > MAX_TITLE ? `${s.slice(0, MAX_TITLE - 3)}...` : s);
export const lineTitle = (l: { title: string; variant: string | null }) =>
  clip(l.variant ? `${l.title} (${l.variant})` : l.title);

/**
 * Folds the order's lines into one wanted entry per SKU (a SKU can appear on two lines), capped at MAX_QTY.
 * A line without a SKU id (an order read from before the sku_id key existed) cannot be added: it is reported.
 */
export function planAdds(lines: OrderLineIn[]): {
  wanted: Wanted[];
  capped: string[];
  skipped: Skipped[];
} {
  const bySku = new Map<string, Wanted>();
  const skipped: Skipped[] = [];
  const capped: string[] = [];
  for (const l of lines) {
    if (l.customisation && l.customisation.length > 0) {
      skipped.push({ title: lineTitle(l), reason: "customised" });
      continue;
    }
    if (!l.skuId) {
      skipped.push({ title: lineTitle(l), reason: "unavailable" });
      continue;
    }
    const prev = bySku.get(l.skuId);
    bySku.set(l.skuId, {
      skuId: l.skuId,
      title: prev?.title ?? lineTitle(l),
      qty: (prev?.qty ?? 0) + Math.max(1, Math.floor(l.qty)),
    });
  }
  const wanted = [...bySku.values()].map((w) => {
    if (w.qty > MAX_QTY) {
      capped.push(w.title);
      return { ...w, qty: MAX_QTY };
    }
    return w;
  });
  return { wanted, capped, skipped };
}

/** Maps the stable RPC error code of a failed add to a reason the customer can read. */
export function reasonForError(code: string): SkipReason {
  switch (code) {
    case "unavailable":
    case "not_found":
      return "unavailable";
    case "cart_full":
      return "cart_full";
    case "customisation_required":
    case "customisation_too_long":
    case "customisation_invalid_choice":
    case "customisation_unknown_field":
    case "customisation_invalid_value":
      return "customised";
    case "rate_limited":
    case "request_in_progress":
    case "network":
      return "try_again";
    default:
      return "error";
  }
}

export type CartLineLike = {
  itemId: string;
  skuId: string;
  qty: number;
  problems: string[];
};

export type Rollback = { itemId: string; toQty: number | null };

/**
 * After the adds, the live cart preview says which of the added items cannot be bought (out of stock or no
 * longer sold). Each is put back to what the cart held before (`toQty` null = remove the line).
 * Items whose price differs are kept and reported.
 */
export function judgeAfterAdd(
  added: Wanted[],
  before: ReadonlyMap<string, number>,
  after: readonly CartLineLike[],
): { rollbacks: Rollback[]; skipped: Skipped[]; kept: Wanted[]; priceChanged: string[] } {
  const bySku = new Map(after.map((l) => [l.skuId, l]));
  const rollbacks: Rollback[] = [];
  const skipped: Skipped[] = [];
  const kept: Wanted[] = [];
  const priceChanged: string[] = [];
  for (const w of added) {
    const line = bySku.get(w.skuId);
    if (!line) {
      // the line vanished between the add and the read: do not claim it was added
      skipped.push({ title: w.title, reason: "try_again" });
      continue;
    }
    const gone = line.problems.includes("unavailable");
    const out = line.problems.includes("out_of_stock");
    if (gone || out) {
      const prior = before.get(w.skuId) ?? 0;
      rollbacks.push({ itemId: line.itemId, toQty: prior > 0 ? prior : null });
      skipped.push({ title: w.title, reason: gone ? "unavailable" : "out_of_stock" });
      continue;
    }
    kept.push(w);
    if (line.problems.includes("price_changed")) priceChanged.push(w.title);
  }
  return { rollbacks, skipped, kept, priceChanged };
}

export function buildNote(parts: {
  added: number;
  skipped: Skipped[];
  capped: string[];
  priceChanged: string[];
}): BuyAgainNote {
  return {
    added: parts.added,
    skipped: parts.skipped.slice(0, MAX_LISTED),
    capped: parts.capped.slice(0, MAX_LISTED),
    priceChanged: parts.priceChanged.slice(0, MAX_LISTED),
  };
}

const strList = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string")
        .map(clip)
        .slice(0, MAX_LISTED)
    : [];

/** Reads the note cookie back. Display only: anything malformed is ignored. */
export function parseBuyAgainNote(raw: string | undefined): BuyAgainNote | null {
  if (!raw) return null;
  try {
    const o: unknown = JSON.parse(raw);
    if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
    const r = o as Record<string, unknown>;
    const added = r["added"];
    if (typeof added !== "number" || !Number.isInteger(added) || added < 0) return null;
    const skipped: Skipped[] = Array.isArray(r["skipped"])
      ? r["skipped"]
          .flatMap((x): Skipped[] => {
            if (typeof x !== "object" || x === null) return [];
            const e = x as Record<string, unknown>;
            const reason = SKIP_REASONS.find((s) => s === e["reason"]);
            return typeof e["title"] === "string" && reason
              ? [{ title: clip(e["title"]), reason }]
              : [];
          })
          .slice(0, MAX_LISTED)
      : [];
    return {
      added,
      skipped,
      capped: strList(r["capped"]),
      priceChanged: strList(r["priceChanged"]),
      ...(r["source"] === "wishlist" ? { source: "wishlist" as const } : {}),
    };
  } catch {
    return null;
  }
}

/** What the orchestration needs from a cart. The Server Action backs it with the signed-in cart RPCs. */
export type CartPort = {
  /** Current lines with live problems (get_cart merged with checkout_preview). */
  snapshot(): Promise<CartLineLike[]>;
  /** Adds qty of one SKU through the normal add path. Throws an Error whose `code` is the stable RPC code. */
  add(skuId: string, qty: number): Promise<void>;
  setQty(itemId: string, qty: number): Promise<void>;
  remove(itemId: string): Promise<void>;
};

const codeOf = (e: unknown): string =>
  typeof e === "object" && e !== null && "code" in e && typeof e.code === "string"
    ? e.code
    : "network";

/**
 * Adds a past order's lines back through the cart's own add path (price and purchasability are checked by the
 * RPC), then reads the live preview: whatever is out of stock or gone is put back to what the cart held before.
 * Never throws for a single item; every item ends up added or in `skipped` with a reason.
 */
export async function runBuyAgain(lines: OrderLineIn[], port: CartPort): Promise<BuyAgainNote> {
  return (await runBuyAgainDetailed(lines, port)).note;
}

/**
 * Same as runBuyAgain, and also says which SKUs ended up in the cart (`keptSkuIds`). The wishlist uses it to remove
 * exactly the items that moved; a skipped item stays where it was.
 */
export async function runBuyAgainDetailed(
  lines: OrderLineIn[],
  port: CartPort,
): Promise<{ note: BuyAgainNote; keptSkuIds: string[] }> {
  const plan = planAdds(lines);
  const skipped: Skipped[] = [...plan.skipped];
  if (plan.wanted.length === 0) {
    return { note: buildNote({ added: 0, skipped, capped: [], priceChanged: [] }), keptSkuIds: [] };
  }

  const before = new Map<string, number>();
  for (const l of await port.snapshot()) before.set(l.skuId, (before.get(l.skuId) ?? 0) + l.qty);

  const added: Wanted[] = [];
  let stopped = false;
  for (const w of plan.wanted) {
    if (stopped) {
      skipped.push({ title: w.title, reason: "try_again" });
      continue;
    }
    try {
      await port.add(w.skuId, w.qty);
      added.push(w);
    } catch (e) {
      const code = codeOf(e);
      skipped.push({ title: w.title, reason: reasonForError(code) });
      // a limiter or a dropped connection will not clear within this request
      if (code === "rate_limited" || code === "network") stopped = true;
    }
  }
  if (added.length === 0) {
    return { note: buildNote({ added: 0, skipped, capped: [], priceChanged: [] }), keptSkuIds: [] };
  }

  const judged = judgeAfterAdd(added, before, await port.snapshot());
  for (const r of judged.rollbacks) {
    try {
      if (r.toQty === null) await port.remove(r.itemId);
      else await port.setQty(r.itemId, r.toQty);
    } catch {
      // The line stays in the cart flagged by the cart's own stock warning; the customer is still told.
    }
  }
  const keptTitles = new Set(judged.kept.map((w) => w.title));
  return {
    note: buildNote({
      added: judged.kept.length,
      skipped: [...skipped, ...judged.skipped],
      capped: plan.capped.filter((t) => keptTitles.has(t)),
      priceChanged: judged.priceChanged,
    }),
    keptSkuIds: judged.kept.map((w) => w.skuId),
  };
}
