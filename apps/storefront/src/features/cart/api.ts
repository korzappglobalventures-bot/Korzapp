import "server-only";
import { arr, bool, callRpc, num, optNum, rec, str } from "../../lib/rpc";
import { createClient } from "../../lib/supabase/server";
import { parseCoupon } from "./coupon";
import { parseChoices } from "./customisation";
import { readGuestToken } from "./guest";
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
  const sellerFees = new Map(sellers.map((s) => [s.id, s.fee] as const));
  const sellerDiscounts = new Map(sellers.map((s) => [s.id, s.discount] as const));
  const coupon = parseCoupon(o["coupon"]);
  return {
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

/** The signed-in cart with live problems and totals: get_cart (what is in it) merged with checkout_preview. */
export async function getCartView(): Promise<CartView> {
  const [cartData, previewData] = await Promise.all([
    callRpc("get_cart"),
    callRpc("checkout_preview"),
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
        discountPaise: 0,
      }
    );
  });
  return buildView(lines, preview, true);
}

/** The guest cart of this browser (live price and stock from guest_cart_preview); empty without a token. */
export async function getGuestCartView(): Promise<CartView> {
  const token = await readGuestToken();
  if (!token) return buildView([], parsePreview(emptyPreview), false);
  const preview = parsePreview(await callRpc("guest_cart_preview", { p_token: token }));
  return buildView(preview.lines, preview, false);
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
