import "server-only";
import { arr, bool, callRpc, num, optNum, rec, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { parseCoupon } from "./coupon";
import { parseChoices } from "./customisation";
import { readGuestToken } from "./guest";
import { imageSources } from "../catalog/image-url";
import { parseLineCards, skuIdsOf, type RawLineCard } from "./line-cards";
import type { CartLine, CartView, SellerGroup } from "./types";

// Signed-in cart reads. NEVER cached (`use cache` is for the public catalogue only): they carry
// the user's data and must reflect the last mutation. Callers must sit behind <Suspense>.

type CartRow = { itemId: string; skuId: string; sellerId: string; title: string; qty: number };

function parseCart(data: unknown): CartRow[] {
  const o = rec(data, "cart");
  return arr(o["items"], "cart.items").map((raw) => {
    const i = rec(raw, "cart item");
    return {
      itemId: str(i["item_id"], "item_id"),
      skuId: str(i["sku_id"], "sku_id"),
      sellerId: str(i["seller_id"], "seller_id"),
      title: str(i["title"] ?? "", "title"),
      qty: num(i["qty"], "qty"),
    };
  });
}

type PreviewLine = CartLine;

/** A discount number the server may omit (an older database): 0 when absent or not a number. */
function discountOf(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** Seller ids whose home delivery staff paused (checkout_preview switches.self_delivery_paused_sellers, 0224). An older database has no key: none. */
export function pausedSellerIds(switches: unknown): string[] {
  if (typeof switches !== "object" || switches === null) return [];
  const list = (switches as Record<string, unknown>)["self_delivery_paused_sellers"];
  if (!Array.isArray(list)) return [];
  const ids: string[] = [];
  for (const x of list) {
    const id =
      typeof x === "object" && x !== null ? (x as Record<string, unknown>)["seller_id"] : null;
    if (typeof id === "string") ids.push(id);
  }
  return ids;
}

function parsePreview(data: unknown) {
  const o = rec(data, "preview");
  const lines: PreviewLine[] = arr(o["lines"], "preview.lines").map((raw) => {
    const l = rec(raw, "preview line");
    return {
      itemId: str(l["item_id"], "item_id"),
      skuId: str(l["sku_id"], "sku_id"),
      sellerId: str(l["seller_id"], "seller_id"),
      title: str(l["title"] ?? "", "title"),
      qty: num(l["qty"], "qty"),
      unitPricePaise: optNum(l["unit_price_paise"], "unit_price_paise"),
      lineTotalPaise: optNum(l["line_total_paise"], "line_total_paise"),
      addedPricePaise: num(l["added_price_paise"], "added_price_paise"),
      availableQty: num(l["available_qty"], "available_qty"),
      problems: arr(l["problems"], "problems").map((p) => str(p, "problem")),
      blocking: bool(l["blocking"], "blocking"),
      customisation: parseChoices(l["customisation"]),
      codAllowed: l["cod_allowed"] !== false,
      discountPaise: discountOf(l["discount_paise"]),
    };
  });
  const totals = rec(o["totals"], "preview.totals");
  const sellers = arr(o["sellers"], "preview.sellers").map((raw) => {
    const s = rec(raw, "preview seller");
    return {
      id: str(s["seller_id"], "seller_id"),
      fee: num(s["delivery_fee_paise"], "delivery_fee_paise"),
      discount: discountOf(s["discount_paise"]),
    };
  });
  const pausedShops = new Set(pausedSellerIds(o["switches"]));
  const sellerFees = new Map(sellers.map((s) => [s.id, s.fee] as const));
  const sellerDiscounts = new Map(sellers.map((s) => [s.id, s.discount] as const));
  const coupon = parseCoupon(o["coupon"]);
  return {
    pausedShops,
    sellerFees,
    sellerDiscounts,
    coupon,
    discountPaise: discountOf(totals["discount_paise"]),
    ok: bool(o["ok"], "ok"),
    taxMode: str(o["tax_mode"], "tax_mode"),
    problems: arr(o["problems"], "preview.problems").map((p) => str(p, "problem")),
    lines,
    subtotalPaise: num(totals["subtotal_paise"], "subtotal_paise"),
    deliveryFeePaise: num(totals["delivery_fee_paise"], "delivery_fee_paise"),
    totalPaise: num(totals["total_paise"], "total_paise"),
  };
}

function buildView(
  lines: CartLine[],
  preview: ReturnType<typeof parsePreview>,
  signedIn: boolean,
): CartView {
  // Group per seller, keeping the cart's own line order for both lines and groups.
  const groups: SellerGroup[] = [];
  for (const line of lines) {
    let g = groups.find((x) => x.sellerId === line.sellerId);
    if (!g) {
      g = {
        sellerId: line.sellerId,
        lines: [],
        subtotalPaise: 0,
        deliveryFeePaise: preview.sellerFees.get(line.sellerId) ?? 0,
        discountPaise: preview.sellerDiscounts.get(line.sellerId) ?? 0,
        ...(preview.pausedShops.has(line.sellerId) ? { deliveryPaused: true } : {}),
      };
      groups.push(g);
    }
    g.lines.push(line);
    if (!line.blocking && line.lineTotalPaise !== null) g.subtotalPaise += line.lineTotalPaise;
  }

  return {
    signedIn,
    ok: preview.ok,
    taxMode: preview.taxMode,
    problems: preview.problems,
    groups,
    lineCount: lines.length,
    itemCount: lines.reduce((n, l) => n + l.qty, 0),
    subtotalPaise: preview.subtotalPaise,
    deliveryFeePaise: preview.deliveryFeePaise,
    codFeePaise: 0, // PLACEHOLDER [TBD - client: COD fee yes/no]; place_order bills 0 too
    totalPaise: preview.totalPaise,
    discountPaise: preview.discountPaise,
    coupon: preview.coupon,
  };
}

/**
 * Photo, product link and shop name for these lines (api.cart_line_cards, 0217): ONE read per cart, none for an empty one. A display
 * extra: any failure (including the function not being applied yet) gives an empty map and the cart renders exactly as without it.
 */
export async function readLineCards(
  lines: readonly { skuId: string }[],
): Promise<Map<string, RawLineCard>> {
  const ids = skuIdsOf(lines);
  if (ids.length === 0) return new Map();
  try {
    return parseLineCards(await callRpc("cart_line_cards", { p_sku_ids: ids }));
  } catch {
    return new Map();
  }
}

/** Attach the cards to a built view (lines get a photo and link, groups a shop name). Pure apart from the URL helper. */
function withCards(view: CartView, cards: Map<string, RawLineCard>): CartView {
  if (cards.size === 0) return view;
  return {
    ...view,
    groups: view.groups.map((g) => {
      const named = g.lines
        .map((l) => cards.get(l.skuId))
        .find((c) => c && c.sellerId === g.sellerId);
      return {
        ...g,
        ...(named ? { sellerName: named.sellerName, sellerSlug: named.sellerSlug } : {}),
        lines: g.lines.map((l) => {
          const c = cards.get(l.skuId);
          if (!c) return l;
          const img = imageSources(c.imagePath);
          return {
            ...l,
            card: {
              imageUrl: img?.url ?? null,
              ...(img?.srcSet ? { imageSrcSet: img.srcSet } : {}),
              imageAlt: c.imageAlt ?? l.title,
              productSlug: c.productSlug,
            },
          };
        }),
      };
    }),
  };
}

/** The signed-in cart with live problems and totals: get_cart (what is in it) merged with checkout_preview. */
export async function getCartView(): Promise<CartView> {
  // The cards need only the SKU ids from get_cart, so they start as soon as it answers, in parallel with checkout_preview: no extra wait.
  const cartRead = callRpc("get_cart");
  const [cartData, previewData, cards] = await Promise.all([
    cartRead,
    callRpc("checkout_preview"),
    cartRead.then((d) => readLineCards(parseCart(d))).catch(() => new Map<string, RawLineCard>()),
  ]);
  const rows = parseCart(cartData);
  const preview = parsePreview(previewData);
  const byItem = new Map(preview.lines.map((l) => [l.itemId, l]));

  const lines: CartLine[] = rows.map((r) => {
    const p = byItem.get(r.itemId);
    return (
      p ?? {
        ...r,
        unitPricePaise: null,
        lineTotalPaise: null,
        addedPricePaise: 0,
        availableQty: 0,
        problems: [],
        blocking: false,
        customisation: [],
        codAllowed: true,
        discountPaise: 0,
      }
    );
  });
  return withCards(buildView(lines, preview, true), cards);
}

/** The guest cart of this browser (live price and stock from guest_cart_preview); empty without a token. */
export async function getGuestCartView(): Promise<CartView> {
  const token = await readGuestToken();
  if (!token) return buildView([], parsePreview(emptyPreview), false);
  const preview = parsePreview(await callRpc("guest_cart_preview", { p_token: token }));
  // A guest preview already names the SKUs, so the cards follow it (one more round trip, only for a non-empty cart).
  return withCards(buildView(preview.lines, preview, false), await readLineCards(preview.lines));
}

const emptyPreview = {
  ok: false,
  tax_mode: "placeholder_no_gst",
  problems: ["cart_empty"],
  lines: [],
  sellers: [],
  totals: { subtotal_paise: 0, delivery_fee_paise: 0, total_paise: 0 },
};

/** The /cart page: the account cart when signed in, the guest cart otherwise. */
export async function getCartViewForVisitor(): Promise<CartView> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims ? getCartView() : getGuestCartView();
}

/** Item count for the header badge, or null when signed out / on any failure (never breaks a page). */
export async function getCartItemCount(): Promise<number | null> {
  try {
    const rows = parseCart(await callRpc("get_cart"));
    return rows.reduce((n, r) => n + r.qty, 0);
  } catch {
    return null;
  }
}

/** Header badge for a signed-out visitor with a guest cart; null on any failure. */
export async function getGuestCartItemCount(): Promise<number | null> {
  try {
    const token = await readGuestToken();
    if (!token) return 0;
    const n = await callRpc("guest_cart_count", { p_token: token });
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  }
}
