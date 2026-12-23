// Audit pass 2: seller screens the baseline missed (login, coupons, returns, courier label, commission requests,
// message preferences, the delivery-agent-only variants). See tools/ui-audit/pass2/shared.ts.
// Fixture shapes follow the seller app's zod parsers: features/coupons/schema.ts, features/returns/schema.ts,
// features/fulfilment/courier-api.ts, features/products/rate-requests.ts, features/notify-prefs/schema.ts.
import { orderItem, ordersPage, sellerBase } from "../../../tests/e2e/helpers/fixtures-seller";
import type { AuditEntry } from "../manifest";
import { seller } from "./shared";

const ISO = "2026-12-10T10:00:00Z";
const id = (n: number) => `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`;
const agentOnly = { ...sellerBase, my_seller_access: { seller_count: 1, agent_only: true } };

// ---------- coupons (api.seller_coupon_*, migration 0163) ----------

const rules = {
  self_serve: false,
  max_percent_bps: null,
  max_budget_paise: null,
  max_days: null,
  max_open: 50,
  max_auto: 5,
};

const coupon = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n),
  code: `SHOP${n}0`,
  title: `${n}0% off lamps`,
  kind: "percent",
  value_bps: n * 1000,
  value_paise: null,
  max_discount_paise: 20000,
  min_order_paise: 49900,
  budget_paise: 500000,
  used_paise: 12500,
  per_user_limit: 1,
  first_order_only: false,
  auto_apply: false,
  valid_from: "2026-12-01T00:00:00Z",
  valid_to: "2027-01-31T00:00:00Z",
  status: "active",
  state: "active",
  missing: [],
  limits: [],
  held_by_staff: false,
  version: 3,
  redemptions: { held: 1, applied: 4, released: 0 },
  ...over,
});

const couponList = [
  coupon(1),
  coupon(2, {
    status: "pending_approval",
    state: "pending_approval",
    used_paise: 0,
    redemptions: { held: 0, applied: 0, released: 0 },
  }),
  coupon(3, {
    kind: "flat",
    value_bps: null,
    value_paise: 5000,
    max_discount_paise: null,
    title: "Flat 50 off",
    status: "draft",
    state: "draft",
    used_paise: 0,
    missing: ["budget"],
    redemptions: { held: 0, applied: 0, released: 0 },
  }),
  coupon(4, { status: "paused", state: "paused", held_by_staff: true }),
  coupon(5, { status: "expired", state: "expired", valid_to: "2026-11-30T00:00:00Z" }),
];

const history = [
  { at: "2026-11-28T09:00:00Z", action: "coupon.create", reason: null, by_staff: false },
  { at: "2026-11-29T09:00:00Z", action: "coupon.request_approval", reason: null, by_staff: false },
  { at: "2026-11-30T12:00:00Z", action: "coupon.approve", reason: "Looks fine", by_staff: true },
  { at: "2026-12-01T00:00:00Z", action: "coupon.activate", reason: null, by_staff: false },
];

const redemptions = {
  items: [
    {
      id: 1,
      status: "applied",
      discount_paise: 4990,
      at: "2026-12-05T10:00:00Z",
      order_no: "KZ-TEST-0001",
    },
    {
      id: 2,
      status: "applied",
      discount_paise: 7980,
      at: "2026-12-06T11:00:00Z",
      order_no: "KZ-TEST-0002",
    },
    {
      id: 3,
      status: "held",
      discount_paise: 4990,
      at: "2026-12-09T12:00:00Z",
      order_no: "KZ-TEST-0003",
    },
  ],
  has_more: false,
};

const COUPONS: AuditEntry[] = [
  seller(
    "coupons.list",
    "/coupons",
    "Shop coupons: active, waiting for approval, draft, paused by staff and ended",
    {
      ...sellerBase,
      seller_coupon_list: {
        items: couponList,
        has_more: false,
        rules,
        counts: { active: 1, pending_approval: 1, draft: 1, paused: 1, expired: 1 },
      },
    },
  ),
  seller("coupons.empty", "/coupons", "Shop coupons: none made yet", {
    ...sellerBase,
    seller_coupon_list: { items: [], has_more: false, rules, counts: {} },
  }),
  seller("coupons.new", "/coupons/new", "New coupon form (empty)", {
    ...sellerBase,
    seller_coupon_list: { items: [], has_more: false, rules, counts: {} },
  }),
  seller(
    "coupons.detail-active",
    `/coupons/${id(1)}`,
    "An active coupon with its redemptions and history",
    {
      ...sellerBase,
      seller_coupon_get: { ...coupon(1), rules, history },
      seller_coupon_redemptions: redemptions,
    },
  ),
  seller(
    "coupons.detail-pending",
    `/coupons/${id(2)}`,
    "A coupon waiting for a Korzapp person to approve it",
    {
      ...sellerBase,
      seller_coupon_get: { ...couponList[1], rules, history: history.slice(0, 2) },
      seller_coupon_redemptions: { items: [], has_more: false },
    },
  ),
  seller("coupons.detail-draft", `/coupons/${id(3)}`, "A draft coupon that is missing its budget", {
    ...sellerBase,
    seller_coupon_get: { ...couponList[2], rules, history: history.slice(0, 1) },
  }),
];

// ---------- returns (api.seller_returns / seller_return_detail, migrations 0121, 0132 to 0134) ----------

const RET = id(50);
const returnRow = (
  n: number,
  status: string,
  group: string,
  over: Record<string, unknown> = {},
) => ({
  return_id: id(50 + n),
  short_code: `RT-TEST-00${n}`,
  status,
  group,
  created_at: ISO,
  customer_choice: n % 2 ? "pickup" : "dropoff",
  order_no: `KZ-TEST-000${n}`,
  item_count: 1,
  has_fault: n % 2 === 1,
  ...over,
});

const line = {
  order_item_id: id(80),
  title: "Test lamp 1",
  qty: 1,
  reason_code: "damaged",
  reason_kind: "fault",
  reason: { en: "Arrived damaged", hi: "टूटा हुआ आया" },
};

const returnDetail = (over: Record<string, unknown> = {}) => ({
  return_id: RET,
  short_code: "RT-TEST-001",
  status: "return_requested",
  group: "needs_answer",
  created_at: ISO,
  order_no: "KZ-TEST-0001",
  shipment_id: id(90),
  customer_choice: "pickup",
  pickup_by: null,
  customer_note: "The base of the lamp is cracked.",
  window_ends_at: "2026-12-12T10:00:00Z",
  decision_reason: null,
  can_answer: false,
  can_confirm_pickup: false,
  can_record_qc: false,
  code: null,
  qc: null,
  refund: null,
  claim: null,
  pickup_address: null,
  lines: [line],
  events: [{ at: ISO, status: "return_requested", by: "customer", reason: null }],
  photos: [],
  ...over,
});

const pickupAddress = {
  name: "Test Customer",
  line1: "12 Test Street",
  line2: "Near the test park",
  landmark: null,
  city: "Kota",
  pincode: "324001",
};

const RETURNS: AuditEntry[] = [
  seller("returns.list", "/returns", "Return requests in every group", {
    ...sellerBase,
    seller_returns: {
      items: [
        returnRow(1, "return_requested", "needs_answer"),
        returnRow(2, "pickup_scheduled", "in_progress"),
        returnRow(3, "return_picked_up", "in_progress"),
        returnRow(4, "pickup_rejected", "rejected"),
        returnRow(5, "refunded", "closed"),
      ],
      counts: { needs_answer: 1, in_progress: 2, rejected: 1, closed: 1 },
      next: null,
    },
  }),
  seller("returns.empty", "/returns", "No return requests", {
    ...sellerBase,
    seller_returns: { items: [], counts: {}, next: null },
  }),
  seller(
    "returns.detail-requested",
    `/returns/${RET}`,
    "A new return request: the seller must accept or reject it",
    { ...sellerBase, seller_return_detail: returnDetail({ can_answer: true }) },
  ),
  seller(
    "returns.detail-pickup",
    `/returns/${RET}`,
    "Accepted, pickup scheduled: the pickup address and the hand-over code panel",
    {
      ...sellerBase,
      seller_return_detail: returnDetail({
        status: "pickup_scheduled",
        group: "in_progress",
        pickup_by: "seller",
        can_confirm_pickup: true,
        code: { attempts_left: 5, locked_until: null },
        refund: { state: "none" },
        pickup_address: pickupAddress,
        events: [
          { at: ISO, status: "return_requested", by: "customer", reason: null },
          { at: "2026-12-10T12:00:00Z", status: "pickup_scheduled", by: "seller", reason: null },
        ],
      }),
      // not a rider (HYPERLOCAL) return: the rider panel draws nothing
      get_return_pickup: { return_id: RET, attempts: 0, can_request: false, pickup: null },
    },
  ),
  seller(
    "returns.detail-qc",
    `/returns/${RET}`,
    "Picked up: the quality check panel (pass or fail, restock, photos)",
    {
      ...sellerBase,
      seller_return_detail: returnDetail({
        status: "return_picked_up",
        group: "in_progress",
        pickup_by: "seller",
        can_record_qc: true,
        refund: { state: "pending" },
        events: [
          { at: ISO, status: "return_requested", by: "customer", reason: null },
          { at: "2026-12-10T12:00:00Z", status: "pickup_scheduled", by: "seller", reason: null },
          { at: "2026-12-11T09:00:00Z", status: "return_picked_up", by: "seller", reason: null },
        ],
      }),
    },
  ),
];

// ---------- courier label (api.seller_courier_label, migration 0212) ----------

const LABELS: AuditEntry[] = [
  seller("labels.courier", `/labels/${id(90)}`, "Printable courier label (mock courier)", {
    ...sellerBase,
    seller_courier_label: {
      awb_code: "MOCK123456789",
      courier_name: "Mock Courier",
      order_no: "KZ-TEST-0001",
      weight_g: 750,
      payment: "prepaid",
      pickup_scheduled_at: "2026-12-11T10:00:00Z",
      from: {
        shop: "Test Lamp Shop",
        address: { line1: "4 Workshop Lane", city: "Kota", state: "Rajasthan" },
        pincode: "324005",
      },
      to: {
        name: "Test Customer",
        phone: "+91 99999 00001",
        line1: "12 Test Street",
        line2: "Near the test park",
        city: "Kota",
        pincode: "324001",
      },
      items: 2,
    },
  }),
];

// ---------- settings: commission requests (0131) and message preferences (0150 to 0153) ----------

const rateRequest = (n: number, status: string, over: Record<string, unknown> = {}) => ({
  id: n,
  product_id: id(20 + n),
  product_title: `Test lamp ${n}`,
  current_bps: 100,
  proposed_bps: 50,
  reason: "Small margin on this item",
  status,
  created_at: ISO,
  decided_at: status === "pending" ? null : "2026-12-11T10:00:00Z",
  decision_reason: status === "rejected" ? "Rate already at the floor" : null,
  ...over,
});

const SETTINGS: AuditEntry[] = [
  seller(
    "settings.commission",
    "/settings/commission",
    "Lower-rate requests: pending, approved, rejected and withdrawn",
    {
      ...sellerBase,
      seller_rate_requests: {
        items: [
          rateRequest(1, "pending"),
          rateRequest(2, "approved"),
          rateRequest(3, "rejected"),
          rateRequest(4, "withdrawn"),
        ],
      },
    },
  ),
  seller("settings.commission-empty", "/settings/commission", "No lower-rate requests", {
    ...sellerBase,
  }),
  seller(
    "settings.messages",
    "/settings/messages",
    "Message channels: WhatsApp then SMS on, email off (no email on file)",
    {
      ...sellerBase,
      my_notification_prefs: {
        channels: ["whatsapp", "sms"],
        has_phone: true,
        has_email: false,
        version: 1,
      },
    },
  ),
];

// ---------- delivery-agent-only person (api.my_seller_access, migration 0102) ----------

const AGENT: AuditEntry[] = [
  seller("dashboard.agent-only", "/", "Deliveries-only home for a delivery agent", {
    ...agentOnly,
    // the home asks twice (p_status packed, then out_for_delivery) and shows each total
    seller_orders: (args: Record<string, unknown>) =>
      args["p_status"] === "packed"
        ? ordersPage([orderItem(1, "packed"), orderItem(3, "packed")])
        : ordersPage([orderItem(2, "out_for_delivery")]),
  }),
  seller(
    "more.agent-only",
    "/more",
    "More for a delivery agent: a note instead of the menu",
    agentOnly,
  ),
];

export const ENTRIES: AuditEntry[] = [
  seller("login.signed-out", "/login", "Phone sign-in, signed out", {}, { signedOut: true }),
  ...COUPONS,
  ...RETURNS,
  ...LABELS,
  ...SETTINGS,
  ...AGENT,
];
