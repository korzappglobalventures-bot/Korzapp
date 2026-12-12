// UI-ONLY MOCK DATA — wire to RPC later. Nothing in this file calls Supabase; it synthesises a
// self-consistent preview order from the route's :orderId so the Order Detail & Control screen
// (Group A, Batch 1) can be built and reviewed before the real admin_order_detail RPC exists.
import type { OrderStatusFilter } from "../orders/filters";

export type DeliveryMode = "SELF" | "HYPERLOCAL" | "PICKUP" | "COURIER";

export const OVERRIDE_DELIVERY_MODES: readonly DeliveryMode[] = [
  "SELF",
  "HYPERLOCAL",
  "PICKUP",
  "COURIER",
];

export const OVERRIDE_STATUSES = [
  "pending_payment",
  "confirmed",
  "cancelled",
  "closed",
  "completed",
] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

export type OrderStatus = OrderStatusFilter | "placed" | "completed";

export type TimelineStepKey = "placed" | "confirmed" | "accepted" | "packed" | "out_for_delivery";
export const TIMELINE_STEPS: readonly TimelineStepKey[] = [
  "placed",
  "confirmed",
  "accepted",
  "packed",
  "out_for_delivery",
];

export interface TimelineStep {
  key: TimelineStepKey;
  /** ISO timestamp once reached, null while still ahead. */
  at: string | null;
}

export type OverrideAction =
  "force_cancel" | "fix_address" | "override_delivery_mode" | "override_status";

export interface OverrideHistoryEntry {
  id: string;
  action: OverrideAction;
  reason: string;
  at: string;
  detail: string;
}

export interface ShippingAddress {
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
}

export interface OrderDetailMock {
  order_id: string;
  order_no: string;
  status: OrderStatus;
  payment_method: "prepaid" | "cod";
  placed_at: string;
  customer: { name: string; phone: string };
  shipping_address: ShippingAddress;
  delivery_mode: DeliveryMode;
  price: {
    items_subtotal_paise: number;
    discount_paise: number;
    delivery_fee_paise: number;
    gst_paise: number;
    grand_total_paise: number;
  };
  timeline: TimelineStep[];
  history: OverrideHistoryEntry[];
}

const CUSTOMERS = [
  { name: "Aarav Shah", phone: "+919876500011" },
  { name: "Diya Mehta", phone: "+919876500022" },
  { name: "Kabir Nair", phone: "+919876500033" },
  { name: "Isha Verma", phone: "+919876500044" },
];

const PLACES = [
  { city: "Mumbai", state: "Maharashtra", pincode: "400001" },
  { city: "Pune", state: "Maharashtra", pincode: "411001" },
  { city: "Bengaluru", state: "Karnataka", pincode: "560001" },
  { city: "Jaipur", state: "Rajasthan", pincode: "302001" },
];

/** Deterministic hash so the same :orderId always renders the same preview fixture. */
function seedFrom(orderId: string): number {
  let h = 0;
  for (let i = 0; i < orderId.length; i++) h = (h * 31 + orderId.charCodeAt(i)) >>> 0;
  return h;
}

function pick<T>(items: readonly T[], seed: number, salt: number): T {
  return items[(seed + salt) % items.length]!;
}

function buildTimeline(seed: number, placedAt: Date): TimelineStep[] {
  const reached = 1 + (seed % TIMELINE_STEPS.length); // always at least "placed"
  return TIMELINE_STEPS.map((key, i) => ({
    key,
    at: i < reached ? new Date(placedAt.getTime() + i * 45 * 60 * 1000).toISOString() : null,
  }));
}

/** A fresh, self-consistent preview order for the given id. The caller owns all further state
 * (override actions mutate a copy they hold); calling this again always returns the same shape. */
export function getMockOrderDetail(orderId: string): OrderDetailMock {
  const seed = seedFrom(orderId);
  const customer = pick(CUSTOMERS, seed, 0);
  const place = pick(PLACES, seed, 1);
  const paymentMethod = seed % 2 === 0 ? "prepaid" : "cod";
  const deliveryMode = pick(OVERRIDE_DELIVERY_MODES, seed, 2);
  const placedAt = new Date(Date.now() - (seed % 72) * 60 * 60 * 1000);
  const itemsSubtotal = 29_900 + (seed % 12) * 5_500;
  const discount = seed % 3 === 0 ? Math.round(itemsSubtotal * 0.1) : 0;
  const deliveryFee = deliveryMode === "PICKUP" ? 0 : 3_900;
  const taxable = itemsSubtotal - discount;
  const gst = Math.round(taxable * 0.05);
  const grandTotal = taxable + deliveryFee + gst;
  return {
    order_id: orderId,
    order_no: `KZ-${(seed % 900_000).toString().padStart(6, "0")}`,
    status: seed % 7 === 0 ? "closed" : "confirmed",
    payment_method: paymentMethod,
    placed_at: placedAt.toISOString(),
    customer,
    shipping_address: {
      line1: `${12 + (seed % 80)}, MG Road`,
      line2: "",
      city: place.city,
      state: place.state,
      pincode: place.pincode,
    },
    delivery_mode: deliveryMode,
    price: {
      items_subtotal_paise: itemsSubtotal,
      discount_paise: discount,
      delivery_fee_paise: deliveryFee,
      gst_paise: gst,
      grand_total_paise: grandTotal,
    },
    timeline: buildTimeline(seed, placedAt),
    history: [],
  };
}
