"use server";

// "Buy again" on a past order. The browser sends only the order id: the lines and quantities are re-read from the
// server, and every item goes through the cart's own add path (live price and purchasability), then the live preview
// decides stock. The result is left in a short-lived cookie that /cart turns into a message, then the customer lands
// on /cart. Nothing is dropped silently.
import { isLocale, type Locale } from "@korza/i18n";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { callRpc } from "../../lib/rpc";
import { withSignIn } from "../../lib/auth-guard";
import { getCartView } from "../cart/api";
import { localePath } from "../catalog/paths";
import { getMyOrder } from "./api";
import {
  BUY_AGAIN_COOKIE,
  runBuyAgain,
  type BuyAgainNote,
  type CartLineLike,
  type CartPort,
} from "./buy-again-core";

const NOTE_MAX_AGE_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const signedInPort: CartPort = {
  async snapshot(): Promise<CartLineLike[]> {
    const cart = await getCartView();
    return cart.groups.flatMap((g) =>
      g.lines.map((l) => ({ itemId: l.itemId, skuId: l.skuId, qty: l.qty, problems: l.problems })),
    );
  },
  async add(skuId, qty) {
    await callRpc("add_item", { p_sku_id: skuId, p_qty: qty });
  },
  async setQty(itemId, qty) {
    await callRpc("update_item_qty", { p_item_id: itemId, p_qty: qty });
  },
  async remove(itemId) {
    await callRpc("remove_item", { p_item_id: itemId });
  },
};

export async function buyAgain(formData: FormData): Promise<void> {
  const rawLocale = formData.get("locale");
  const locale: Locale = isLocale(rawLocale) ? rawLocale : "en";
  const orderId = formData.get("order");
  if (typeof orderId !== "string" || !UUID.test(orderId)) redirect(localePath(locale, "/orders"));

  const order = await withSignIn(locale, `/orders/${orderId}`, () => getMyOrder(orderId));
  if (!order) redirect(localePath(locale, "/orders"));

  const note: BuyAgainNote = await withSignIn(locale, `/orders/${orderId}`, () =>
    runBuyAgain(order.items, signedInPort),
  );
  (await cookies()).set(BUY_AGAIN_COOKIE, JSON.stringify(note), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: NOTE_MAX_AGE_SECONDS,
  });
  redirect(localePath(locale, "/cart"));
}

/** "Dismiss" on the buy-again notice. */
export async function dismissBuyAgainNote(): Promise<void> {
  (await cookies()).delete(BUY_AGAIN_COOKIE);
}
