import "server-only";
import { arr, bool, callRpc, num, optNum, rec, str } from "../../lib/rpc";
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
    };
  });
  const totals = rec(o["totals"], "preview.totals");
  const sellerFees = new Map(
    arr(o["sellers"], "preview.sellers").map((raw) => {
      const s = rec(raw, "preview seller");
      return [
        str(s["seller_id"], "seller_id"),
        num(s["delivery_fee_paise"], "delivery_fee_paise"),
      ] as const;
    }),
  );
  return {
    sellerFees,
    ok: bool(o["ok"], "ok"),
    taxMode: str(o["tax_mode"], "tax_mode"),
    problems: arr(o["problems"], "preview.problems").map((p) => str(p, "problem")),
    lines,
    subtotalPaise: num(totals["subtotal_paise"], "subtotal_paise"),
    deliveryFeePaise: num(totals["delivery_fee_paise"], "delivery_fee_paise"),
    totalPaise: num(totals["total_paise"], "total_paise"),
  };
}

/** The cart with live problems and totals: get_cart (what is in it) merged with checkout_preview. */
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
      }
    );
  });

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
      };
      groups.push(g);
    }
    g.lines.push(line);
    if (!line.blocking && line.lineTotalPaise !== null) g.subtotalPaise += line.lineTotalPaise;
  }

  return {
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
  };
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
