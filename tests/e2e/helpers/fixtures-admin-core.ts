import { failWith, type MockFixture } from "./mock-backend";

// Fake, low-entropy answers for the admin app core screens (see mock-backend.ts: never a real database).
// Shapes follow the app's own zod parsers in apps/admin/src/features/*/schema.ts.

const ISO = "2026-12-10T10:00:00Z";
const id = (n: number, kind = 1) =>
  `00000000-0000-4000-8000-0000000${kind}${String(n).padStart(4, "0")}`;

export const SELLER_A = id(1, 5);
export const SELLER_B = id(2, 5);
export const PRODUCT_A = id(1, 6);
export const ORDER_A = id(1, 7);

/** What every signed-in admin screen needs: the role gate and the shell's three badge counts. */
export const adminBase: Record<string, MockFixture> = {
  holds_permission: true,
  has_permission: true,
  kyc_queue: { items: [], next: null },
  moderation_queue: { items: [], next: null, total: 0 },
  support_queue: { items: [], next: null },
  // Reads that later features added to these screens (rider pickups 0198, orders seller filter, payments alerts 0205,
  // test payouts 0214): the "nothing to report" answer keeps each case about its own state.
  admin_return_pickup_stuck: { count: 0, items: [] },
  admin_order_seller_options: [],
  // the order sheet's override panel (0240): a person without `orders.override` is refused and sees no panel
  admin_order_override_options: failWith(403, "forbidden"),
  admin_field_visits: failWith(403, "forbidden"), // wave 3C: the field-visit panel hides itself without permission
  kyc_precheck_get: failWith(403, "forbidden"), // wave 3C: the pre-check panel hides itself without permission
  // the returns queue's shop filter (api.admin_return_seller_options): no shop has a return
  admin_return_seller_options: [],
  admin_payments_alerts: {
    counts: { refunds: 0, invariant_breaks: 0, kyc_decrypt_refusals: 0, disputes: 0, total: 0 },
    alert_hours: 72,
    refunds: [],
    invariant_breaks: [],
    kyc_decrypt: { count: 0, last_at: null },
    disputes: [],
  },
  dev_flash_enabled: false,
  // the dashboard's role cards (wave 2, class A 18): nothing waiting
  grievance_queue: { items: [], next: null, breached_count: 0 },
  admin_settlement_queue: { items: [], next: null },
  maker_verification_queue: { items: [], next: null },
};

// ---------- KYC ----------
export const kycItem = (n: number) => ({
  seller_id: id(n, 5),
  display_name: `Test Seller ${n}`,
  legal_name: `Test Legal Name ${n}`,
  tax_segment: "A",
  home_state_code: "27",
  gstin: "27AAAAA0000A1Z5",
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "1234",
  bank_last4: "6789",
  created_by_is_agent: n % 2 === 0,
  submitted_at: ISO,
  age_hours: 5 + n * 20,
  document_count: 2,
  documents_pending: 1,
});
export const kycQueue = (n: number) => ({
  items: Array.from({ length: n }, (_, i) => kycItem(i + 1)),
  next: null,
});

export const kycReview = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_A,
  status: "kyc_pending",
  version: 3,
  display_name: "Test Seller 1",
  legal_name: "Test Legal Name 1",
  tax_segment: "A",
  home_state_code: "27",
  gstin: "27AAAAA0000A1Z5",
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "1234",
  bank: { holder: "Test Holder", ifsc: "TEST0000001", account_last4: "6789", status: "pending" },
  warehouse: { label: "Main workshop", pincode: "400001", address: { line1: "1 Test Road" } },
  timeline: [
    { kind: "created", at: ISO, to_status: "draft" },
    { kind: "submitted", at: ISO, to_status: "kyc_pending" },
  ],
  documents: [
    { id: id(1, 8), doc_type: "pan", status: "uploaded", reason: null, created_at: ISO },
    {
      id: id(2, 8),
      doc_type: "gst_certificate",
      status: "verified",
      reason: null,
      created_at: ISO,
    },
    {
      id: id(3, 8),
      doc_type: "udyam",
      status: "rejected",
      reason: "Blurry scan",
      created_at: ISO,
    },
  ],
  required_documents: ["pan", "gst_certificate", "udyam"],
  missing: [],
  info_request: null,
  decision: null,
  created_by_is_agent: false,
  own_application: false,
  ...over,
});

// ---------- moderation ----------
export const modItem = (n: number) => ({
  product_id: id(n, 6),
  title: `Test lamp ${n}`,
  seller: { id: SELLER_A, display_name: "Test Seller 1" },
  category: "Home decor",
  image: null,
  sku_count: 2,
  price_min_paise: 49900,
  price_max_paise: 79900,
  resubmission: n % 2 === 0,
  submitted_at: ISO,
});
export const modQueue = (n: number) => ({
  items: Array.from({ length: n }, (_, i) => modItem(i + 1)),
  next: null,
  total: n,
});
export const modProduct = (over: Record<string, unknown> = {}) => ({
  product_id: PRODUCT_A,
  seller_id: SELLER_A,
  title: "Test lamp 1",
  description: "A small hand made test lamp.",
  category: { id: id(1, 9), name: "Home decor" },
  hsn_code: "9405",
  origin_country: "IN",
  is_maker_made: true,
  status: "in_review",
  version: 2,
  review_reason: null,
  skus: [
    {
      sku_id: id(1, 3),
      seller_sku: "LAMP-1",
      stock_type: "ready",
      lead_time_days: null,
      mrp_paise: 79900,
      selling_paise: 49900,
      active: true,
    },
  ],
  images: [],
  missing: [],
  seller: { id: SELLER_A, display_name: "Test Seller 1" },
  own_product: false,
  ...over,
});

// ---------- orders ----------
export const adminOrder = (n: number) => ({
  order_id: id(n, 7),
  order_no: `KZ-TEST-000${n}`,
  status: n % 2 ? "confirmed" : "delivered",
  payment_method: n % 2 ? "cod" : "prepaid",
  grand_total_paise: 49900 * n,
  placed_at: ISO,
  shipment_count: 1,
  seller_count: 1,
});
export const adminOrders = (n: number) => ({
  total: n,
  limit: 20,
  offset: 0,
  items: Array.from({ length: n }, (_, i) => adminOrder(i + 1)),
});
export const orderDetail = (over: Record<string, unknown> = {}) => ({
  order_id: ORDER_A,
  order_no: "KZ-TEST-0001",
  status: "confirmed",
  payment_method: "cod",
  placed_at: ISO,
  tax_mode: "intra",
  customer: { name: "Test Customer", phone_e164: "+919999900011" },
  ship_to: {
    name: "Test Customer",
    phone_e164: "+919999900011",
    line1: "1 Test Road",
    line2: null,
    landmark: null,
    city: "Mumbai",
    state_code: "27",
    pincode: "400001",
  },
  totals: {
    items_paise: 49900,
    delivery_fee_paise: 0,
    cod_fee_paise: 0,
    round_off_paise: 0,
    grand_total_paise: 49900,
  },
  items: [
    {
      title: "Test lamp 1",
      variant: { colour: "Red" },
      qty: 1,
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      unit_price_paise: 49900,
      line_total_paise: 49900,
    },
  ],
  shipments: [
    {
      shipment_id: id(1, 4),
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      status: "confirmed",
      delivery_mode: "SELF",
      payment_method: "cod",
      cod_amount_paise: 49900,
      promise_at: null,
      delivered_at: null,
      created_at: ISO,
      slot: null,
    },
  ],
  invoices: [{ number: "INV-TEST-0001", status: "issued" }],
  ...over,
});

// ---------- dashboard trend ----------
export const opsTrend = {
  from: "2026-11-15",
  to: "2026-12-14",
  days: [0, 1, 2, 3, 4, 5, 6].map((i) => ({
    day: `2026-12-${String(8 + i).padStart(2, "0")}`,
    orders: i % 3,
    sales_paise: (i % 3) * 49900,
  })),
  status: { delivered: 4, packed: 2, confirmed: 1 },
  top_sellers: [
    { seller_id: SELLER_A, seller_name: "Test Seller 1", orders: 3, sales_paise: 149700 },
  ],
  total_orders: 7,
  total_sales_paise: 349300,
};
export const emptyOpsTrend = {
  ...opsTrend,
  days: [],
  status: {},
  top_sellers: [],
  total_orders: 0,
  total_sales_paise: 0,
};

// ---------- finance ----------
export const settlement = (n: number, status: string) => ({
  id: id(n, 2),
  seller_id: SELLER_A,
  seller_name: "Test Seller 1",
  amount_paise: 100000 * n,
  status,
  requested_at: ISO,
  reviewed_at: null,
  decision_reason: null,
  version: 1,
  bank: { holder: "Test Holder", ifsc: "TEST0000001", last4: "6789" },
  payable_paise: 250000,
  bank_change_pending: false,
  payout: null,
});
export const settlementQueue = (rows: ReturnType<typeof settlement>[]) => ({
  items: rows,
  next: null,
});
export const codAccounts = {
  sellers: [
    {
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      outstanding_paise: 120000,
      owed_paise: 20000,
      open_receivables: 3,
      payable_paise: 50000,
      oldest_since: ISO,
    },
  ],
  unreconciled: [
    {
      id: id(1, 3),
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      amount_paise: 40000,
      method: "bank_transfer",
      reference: "REF-TEST-1",
      received_on: "2026-12-09",
      status: "recorded",
      recorded_by_me: false,
      reconcile_note: null,
    },
  ],
};
export const depositQueue = {
  pending: [
    {
      id: id(1, 4),
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      kind: "forfeit",
      amount_paise: 10000,
      reason: "Test reason",
      created_at: ISO,
      version: 1,
      proposed_by_me: false,
    },
  ],
  sellers: [
    {
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      required_paise: 500000,
      balance_paise: 300000,
      outstanding_paise: 200000,
    },
  ],
};
export const sellerFinance = {
  seller_id: SELLER_A,
  payable_paise: 250000,
  receivable_paise: 120000,
  reserved_paise: 0,
  available_paise: 130000,
  bank: { id: id(1, 6), holder: "Test Holder", ifsc: "TEST0000001", last4: "6789" },
  bank_pending: {
    id: id(2, 6),
    holder: "Test Holder",
    ifsc: "TEST0000002",
    last4: "1111",
    status: "pending",
  },
};
export const financeAudit = {
  items: [
    {
      id: 1,
      at: ISO,
      action: "settlement.approved",
      actor_role: "finance_admin",
      actor: "Test Staff",
      seller_id: SELLER_A,
      seller_name: "Test Seller 1",
      reason: null,
      detail: {},
    },
  ],
  next: null,
  from: "2026-11-15",
  to: "2026-12-14",
};

// ---------- sellers directory ----------
export const sellerRow = (n: number) => ({
  seller_id: id(n, 5),
  display_name: `Test Seller ${n}`,
  slug: `test-seller-${n}`,
  city: "Mumbai",
  tax_segment: "A",
  status: "approved",
  created_at: ISO,
  verified_maker: n === 1,
});
export const sellersPage = (n: number) => ({
  items: Array.from({ length: n }, (_, i) => sellerRow(i + 1)),
  next: null,
  total: n,
  total_capped: false,
});
export const funnel = {
  lead: null,
  kyc_submitted: 10,
  kyc_approved: 8,
  first_listing: 6,
  live_5_products: 4,
  first_sale: 2,
  as_of: ISO,
};
export const sellerDetail = {
  seller_id: SELLER_A,
  display_name: "Test Seller 1",
  legal_name: "Test Legal Name 1",
  slug: "test-seller-1",
  city: "Mumbai",
  home_state_code: "27",
  tax_segment: "A",
  status: "approved",
  created_at: ISO,
  approved_at: ISO,
  tax_ids: { gstin_last4: "1Z5A", udyam_last4: null, enrolment_last4: null, pan_last4: "1234" },
  bank: { status: "verified", last4: "6789", is_primary: true },
  maker: { verified: true, badge_valid_to: "2027-12-10T00:00:00Z", open_request: false },
  store: {
    logo_path: null,
    description: "A test shop.",
    maker_story: "A test story.",
    saved: true,
  },
  counts: {
    products: { published: 3, draft: 1 },
    orders_30d: 4,
    shipments_30d: { delivered: 3, packed: 1 },
    grievances_open: 0,
    tickets_open_raised_by_seller: 1,
  },
  application_events: [
    { kind: "approved", from_status: "kyc_pending", to_status: "approved", at: ISO, reason: null },
  ],
  maker_history: [
    {
      status: "approved",
      method: "video",
      requested_at: ISO,
      decided_at: ISO,
      reason: null,
      badge_valid_to: "2027-12-10T00:00:00Z",
    },
  ],
};

// ---------- desks that were UI mocks and now read real RPCs ----------
// api.compliance_overview and api.compliance_erasure_list (migration 0116; parsers in features/compliance/schema.ts).
// The phone is eight stars and two digits; the other tabs (exports, consent, audits) load only when opened.
export const complianceReads: Record<string, MockFixture> = {
  compliance_overview: {
    cooling_off: { days: 7, source: "dev_default" },
    erasure: { pending: 1, completed: 1 },
    erasure_pending_blocked: 0,
    exports: { ready: 1 },
    sla_breaches: [],
    audit: { count: 0, latest_year: null },
  },
  compliance_erasure_list: {
    items: [
      {
        request_id: id(1, 9),
        status: "pending",
        requested_at: ISO,
        due_at: "2026-12-17T10:00:00Z",
        attempts: 0,
        last_error: null,
        block_reasons: [],
        completed_at: null,
        cancelled_at: null,
        phone_masked: "********01",
      },
    ],
    next: null,
    total: 1,
    total_capped: false,
  },
};

// api.admin_customers_list (migration 0127; features/customers/schema.ts): masked phone, city, no street or email.
export const customersReads: Record<string, MockFixture> = {
  admin_customers_list: {
    items: [1, 2].map((n) => ({
      customer_id: id(n, 2),
      display_name: n === 2 ? null : `Test Customer ${n}`,
      phone_masked: `********0${n}`,
      city: "Kota",
      state_code: "08",
      orders: n,
      status: "active",
      created_at: ISO,
    })),
    next: null,
    total: 2,
    total_capped: false,
  },
};

// api.fees_list_rates (migration 0130; features/fees/schema.ts): the one rate in force today, the 1% platform default.
export const feesReads: Record<string, MockFixture> = {
  fees_list_rates: {
    items: [
      {
        id: 1,
        scope: "platform",
        scope_id: null,
        scope_label: null,
        category_id: null,
        band_min_paise: null,
        band_max_paise: null,
        rate_bps: 100,
        valid_from: "2026-01-01T00:00:00Z",
        valid_to: null,
        status: "active",
        reason: "Launch default",
        made_by: "system",
        approved_by_you: null,
      },
    ],
    next: null,
  },
};

// api.flags_list (migrations 0119, 0164, 0184; features/flags/schema.ts): the switches the desk offers, all off, as seeded.
const flag = (key: string, description: string, kind = "kill_switch") => ({
  key,
  description,
  kind,
  enabled: false,
  version: 0,
  payload: null,
  updated_at: null,
  changed_by_me: false,
});
export const flagsReads: Record<string, MockFixture> = {
  flags_list: {
    flags: [
      flag("checkout.disabled", "Maintenance mode: stops every new order."),
      flag("cod.disabled", "Stops cash on delivery for every shop."),
      flag("prepaid.disabled", "Stops new online payments (prepaid)."),
      flag("coupons.disabled", "Stops every coupon."),
      flag("banner.maintenance", "A notice at the top of every storefront page.", "release"),
    ],
    seller_switches: { cod: 0, self_delivery: 0 },
  },
  // api.seller_switch_list (0120): no shop has cash on delivery or own delivery switched off
  seller_switch_list: { items: [] },
};
