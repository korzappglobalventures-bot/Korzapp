/** State returned by the cart Server Actions to `useActionState`. `seq` makes each result distinct. */
export type AddToCartState =
  | { status: "idle" }
  | { status: "ok"; qty: number; seq: number }
  | { status: "error"; code: string; seq: number };

export type CartActionState =
  | { status: "idle" }
  | { status: "ok"; message: "updated" | "cleared"; seq: number }
  | { status: "error"; code: string; seq: number };

/** Result of the coupon box: applied (signed in), saved (signed out), removed, or an error code. */
export type CouponActionState =
  | { status: "idle" }
  | {
      status: "ok";
      kind: "applied" | "saved" | "removed";
      code: string;
      discountPaise: number;
      seq: number;
    }
  | {
      status: "error";
      code: string;
      /** coupon_min_order: the smallest order the code needs, in paise, when the server sent it. */
      minOrderPaise?: number;
      seq: number;
    };

export type PlaceOrderState =
  | { status: "idle" }
  | {
      status: "error";
      code: string;
      seq: number;
      /** price_changed: the live total the customer must re-confirm. */
      newTotalPaise?: number;
      /** Set when the order row exists (placed) but the confirmation step failed. */
      orderId?: string;
    };
