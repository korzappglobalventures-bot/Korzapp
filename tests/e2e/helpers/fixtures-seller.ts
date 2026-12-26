import type { MockFixture } from "./mock-backend";

// Fake, low-entropy answers for the seller app (see mock-backend.ts: never a real database). Shapes follow the
// app's own zod parsers in apps/seller/src/features/*/schema.ts.

export const SELLER_ID = "00000000-0000-4000-8000-000000000051";
const ISO = "2026-12-10T10:00:00Z";

export const orderItem = (n: number, status = "confirmed") => ({
  shipment_id: `00000000-0000-4000-8000-00000000010${n}`,
  order_no: `KZ-TEST-000${n}`,
  status,
  delivery_mode: "SELF",
  payment_method: n % 2 ? "cod" : "prepaid",
  cod_amount_paise: n % 2 ? 49900 : 0,
  total_paise: 49900,
  item_count: 2,
  placed_at: ISO,
});

export const ordersPage = (items: ReturnType<typeof orderItem>[], total = items.length) => ({
  total,
  limit: 20,
  offset: 0,
  items,
});

/** What every signed-in seller screen needs: the gate, the language-neutral header, the notification bell. */
export const sellerBase: Record<string, MockFixture> = {
  current_seller_ids: [SELLER_ID],
  has_permission: true,
  my_seller_access: { seller_count: 1, agent_only: false },
  my_notifications: { items: [], next: null, unread_count: 0 },
  // Reads that later features added to these screens (payments 0197 and 0214, commission 0130/0131, brands 0177). Every
  // screen calls them; the "nothing to report" answer keeps each case about its own state.
  seller_linked_account_notice: { applies: false },
  dev_flash_enabled: false,
  seller_commission_rates: { items: [] },
  seller_brands: [],
  // Wave 3 lane 3B reads (0230 to 0237). Each is a quiet "nothing set" answer; the cases that show the feature override them.
  seller_performance: {
    window_days: 30,
    from_day: "2026-11-25",
    to_day: "2026-12-24",
    orders: 12,
    delivered: 9,
    cancelled: 2,
    returns: 1,
    on_time: { available: false, delivered_with_promise: 0, on_time: null },
    reviews: { count: 3, average: 4.3 },
  },
  seller_get_holiday: null,
  seller_get_pickup_hours: { hours: {} },
  seller_my_brands: [],
  seller_get_product_capacity: (args: Record<string, unknown>) => ({
    product_id: String(args["p_product_id"] ?? ""),
    daily_capacity: null,
    ordered_today: 0,
  }),
  seller_get_stock_rule: (args: Record<string, unknown>) => ({
    product_id: String(args["p_product_id"] ?? ""),
    pause_at_zero: false,
    auto_paused: false,
  }),
  seller_get_sku_costs: (args: Record<string, unknown>) => ({
    product_id: String(args["p_product_id"] ?? ""),
    items: [],
  }),
  seller_get_delivery_eta: (args: Record<string, unknown>) => ({
    shipment_id: String(args["p_shipment_id"] ?? ""),
    eta: null,
  }),
  // api.seller_rate_requests (0131): the product page lists the shop's lower-rate requests; none open.
  seller_rate_requests: { items: [] },
  // api.seller_courier (0212): only a COURIER shipment asks. A packed shipment the mock courier has not booked yet
  // ("we will book it"), no tester buttons, so the panel draws in its quietest state.
  seller_courier: (args: Record<string, unknown>) => ({
    shipment_id: String(args["p_shipment_id"] ?? ""),
    status: "packed",
    can_advance: false,
    awb: null,
    ndr: null,
    events: [],
  }),
  // A 1% platform rate on whatever price is asked about (floor rounding, as the server does today).
  commission_quote: (args: Record<string, unknown>) => {
    const base = typeof args["p_price_paise"] === "number" ? (args["p_price_paise"] as number) : 0;
    const commission = Math.floor(base / 100);
    return {
      rate_bps: 100,
      rate_scope: "platform",
      qty: 1,
      base_paise: base,
      commission_paise: commission,
      take_home_paise: base - commission,
    };
  },
};

export const emptyTrend = {
  seller_id: SELLER_ID,
  from: "2026-11-15",
  to: "2026-12-14",
  days: [],
  status: {},
  top_products: [],
  total_orders: 0,
  total_sales_paise: 0,
};

export const trend = {
  seller_id: SELLER_ID,
  from: "2026-12-08",
  to: "2026-12-14",
  days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({
    day: `2026-12-${String(8 + i).padStart(2, "0")}`,
    orders: i % 3,
    sales_paise: (i % 3) * 49900,
  })),
  status: { delivered: 4, packed: 2, confirmed: 1 },
  top_products: [{ title: "Test lamp", units: 3, sales_paise: 149700 }],
  total_orders: 7,
  total_sales_paise: 349300,
};

export const productsEmpty = { items: [], next: null, counts: {} };

export const product = (n: number, status = "published") => ({
  product_id: `00000000-0000-4000-8000-00000000020${n}`,
  title: `Test lamp ${n}`,
  status,
  listing_status: status === "published" ? "published" : null,
  category: { id: "00000000-0000-4000-8000-000000000301", name: "Home decor" },
  image: null,
  sku_count: 1,
  price_min_paise: 79900,
  price_max_paise: 79900,
  stock_available: 5,
  has_made_to_order: false,
  low_stock: false,
  updated_at: ISO,
});

export const earnings = {
  seller_id: SELLER_ID,
  balances: { seller_payable: { posted_paise: 100000, pending_paise: 20000 } },
  totals: {
    in_progress: { shipments: 1, sales_paise: 49900, commission_paise: 499, net_paise: 49401 },
    delivered: { shipments: 3, sales_paise: 149700, commission_paise: 1497, net_paise: 148203 },
    not_counted: 0,
  },
  items: [],
  next: null,
};
