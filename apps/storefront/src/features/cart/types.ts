import type { CouponView } from "./coupon";
import type { CustomisationChoice } from "./customisation";

export type CartLine = {
  itemId: string;
  skuId: string;
  sellerId: string;
  title: string;
  qty: number;
  /** Live unit price; null when the item has no effective price (unavailable). */
  unitPricePaise: number | null;
  lineTotalPaise: number | null;
  addedPricePaise: number;
  availableQty: number;
  /** Problem codes from checkout_preview: unavailable | out_of_stock | price_changed. */
  problems: string[];
  blocking: boolean;
  /** What the customer chose (customisation fields); empty for a plain line. The unit price already includes it. */
  customisation: CustomisationChoice[];
  /** This line's share of the coupon discount, as the server computed it (0 when none). */
  discountPaise: number;
};

export type SellerGroup = {
  sellerId: string;
  lines: CartLine[];
  subtotalPaise: number;
  deliveryFeePaise: number;
  /** This shop's share of the coupon discount (server number, 0 when none). */
  discountPaise: number;
};

export type CartView = {
  /** False for a guest cart: checking out needs sign-in first. */
  signedIn: boolean;
  ok: boolean;
  taxMode: string;
  problems: string[];
  groups: SellerGroup[];
  lineCount: number;
  itemCount: number;
  subtotalPaise: number;
  deliveryFeePaise: number;
  /** Fee for cash on delivery. The preview has no such field yet; 0 until the client decides [TBD]. */
  codFeePaise: number;
  totalPaise: number;
  /** Coupon discount in the total (server number; never computed in the browser). 0 when none. */
  discountPaise: number;
  /** The coupon the server knows for this cart (saved code, applied or not), or null. */
  coupon: CouponView | null;
};
