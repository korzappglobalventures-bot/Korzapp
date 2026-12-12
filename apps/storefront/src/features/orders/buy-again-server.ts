import "server-only";
import { cookies } from "next/headers";
import { callRpc } from "../../lib/rpc";
import { getCartView } from "../cart/api";
import {
  BUY_AGAIN_COOKIE,
  type BuyAgainNote,
  type CartLineLike,
  type CartPort,
} from "./buy-again-core";

const NOTE_MAX_AGE_SECONDS = 600;

/** The signed-in cart behind the buy-again core: every add goes through the cart's own RPCs (live price, purchasable). */
export const signedInPort: CartPort = {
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

/** Leaves the result in a short-lived cookie that /cart turns into a message (display only). */
export async function setBuyAgainNote(note: BuyAgainNote): Promise<void> {
  (await cookies()).set(BUY_AGAIN_COOKIE, JSON.stringify(note), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: NOTE_MAX_AGE_SECONDS,
  });
}
