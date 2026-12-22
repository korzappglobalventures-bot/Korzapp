import type { MockFixture } from "./mock-backend";

// Fake, low-entropy answers for the admin desks (admin users, support, grievances, reviews, CMS, maker
// verifications, delivery exceptions). Shapes follow the zod parsers in apps/admin/src/features/<x>/schema.ts.
// Never a real database (see mock-backend.ts). Merge `adminDesksBase` into the shared admin base later.

const ISO = "2026-12-10T10:00:00Z";
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * What every signed-in admin screen needs: the role gate (holds_permission, any true admits), the permission
 * check some screens call as well, and the three queues the shell reads for its nav badges (KYC, moderation,
 * support). The fake session is aal2 (mock-backend.ts), so the MFA step passes without a network call.
 */
export const adminDesksBase: Record<string, MockFixture> = {
  holds_permission: true,
  has_permission: true,
  kyc_queue: { items: [], next: null },
  moderation_queue: { items: [], next: null, total: 0 },
  support_queue: { items: [], next: null },
  // the invitation lookup only runs when the gate says no; harmless otherwise
  my_staff_invitation: { pending: false },
  // the support queue's shop filter (api.support_seller_options): no shop has a ticket
  support_seller_options: [],
  ...deliveryDesksQuiet(),
};

/**
 * The courier (0212) and rider (0182, 0191, 0195, 0198) desks under the delivery-exceptions queue, as hosted dev is
 * today: switched off, no partner account, nothing booked, nothing stuck. Shapes follow
 * apps/admin/src/features/delivery-exceptions/{courier,rider}-api.ts.
 */
function deliveryDesksQuiet(): Record<string, MockFixture> {
  return {
    admin_courier_overview: {
      on: false,
      enabled_row: false,
      kill_switch: false,
      bands_ok: false,
      dev_ok: false,
      accounts: [],
      awb_24h: {},
      open_ndr: 0,
      config: {},
    },
    admin_courier_list: [],
    admin_hl_overview: {
      on: false,
      enabled_row: false,
      kill_switch: false,
      fee_model_ok: false,
      accounts: [],
      bookings_24h: {},
      quotes_1h: { serviceable: 0, unserviceable: 0 },
      unavailable_shipments: 0,
      config: {},
    },
    admin_hl_readiness: {
      ready: false,
      offered_now: false,
      checks: [
        { key: "provider_account", level: "required", ok: false, count: 0 },
        { key: "enabled_row", level: "required", ok: false },
        { key: "kill_switch_off", level: "required", ok: true },
      ],
    },
    admin_hl_bookings: [],
    admin_return_pickups: [],
    admin_return_pickup_stuck: { count: 0, items: [] },
  };
}

// ---------------------------------------------------------------- admin users
export const staffRole = (over: Record<string, unknown> = {}) => ({
  source: "membership",
  id: uid(900),
  role_code: "ops_admin",
  status: "active",
  granted_at: ISO,
  version: 1,
  invite_expires_at: null,
  invite_expired: false,
  granted_by: { user_id: uid(2), display_name: "Asha Test" },
  ...over,
});

export const staffItem = (n: number, over: Record<string, unknown> = {}) => ({
  user_id: uid(100 + n),
  display_name: n === 3 ? null : `Staff Person ${n}`,
  masked_phone: `+91 99999 0010${n}`,
  profile_status: "active",
  mfa_verified: n !== 2,
  open_request: n === 1,
  roles: [staffRole({ id: uid(900 + n) })],
  ...over,
});

export const staffPage = (items: unknown[]) => ({ items, next: null });

export const staffRequest = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(300 + n),
  kind: "grant",
  version: 1,
  status: "requested",
  role_code: "support_agent",
  target: {
    user_id: uid(100 + n),
    display_name: `Staff Person ${n}`,
    masked_phone: "+91 99999 00101",
  },
  requested_by: { user_id: uid(2), display_name: "Asha Test" },
  requested_at: ISO,
  expires_at: "2026-12-17T10:00:00Z",
  reason: "Needs to answer tickets",
  decided_at: null,
  decision_reason: null,
  decided_by: null,
  can_decide: true,
  can_cancel: false,
  ...over,
});

export const staffDetail = (n = 1, over: Record<string, unknown> = {}) => ({
  user_id: uid(100 + n),
  display_name: `Staff Person ${n}`,
  masked_phone: "+91 99999 00101",
  profile_status: "active",
  mfa_verified: true,
  can_enrol: true,
  roles: [
    staffRole({ id: uid(901) }),
    staffRole({ id: uid(902), role_code: "support_agent", status: "suspended" }),
    staffRole({ id: "17", source: "legacy", role_code: "finance_maker" }),
  ],
  requests: [staffRequest(1, { status: "approved", can_decide: false })],
  history: [
    {
      at: ISO,
      action: "grant",
      reason: "First grant",
      role_code: "ops_admin",
      actor: { user_id: uid(2), display_name: "Asha Test" },
    },
  ],
  ...over,
});

export const rolesList = {
  roles: [
    {
      code: "ops_admin",
      description: null,
      is_system: true,
      permissions: ["orders.view", "tickets.manage"],
      holders: 2,
    },
    {
      code: "support_agent",
      description: null,
      is_system: true,
      permissions: ["tickets.manage"],
      holders: 1,
    },
    {
      code: "super_admin",
      description: null,
      is_system: true,
      permissions: ["orders.view", "tickets.manage", "admins.manage"],
      holders: 1,
    },
  ],
  permission_keys: ["orders.view", "tickets.manage", "admins.manage"],
  draft: true,
  invite_expiry_days: 3,
  request_expiry_days: 7,
};

// -------------------------------------------------------------------- support
export const ticket = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(400 + n),
  ticket_no: `T-100${n}`,
  category: "order_issue",
  subject: `Parcel question ${n}`,
  status: "open",
  order_id: uid(500 + n),
  order_no: `KZ-TEST-000${n}`,
  created_at: ISO,
  requester_id: uid(600 + n),
  requester_type: n % 2 ? "customer" : "seller",
  seller_id: null,
  priority: ["urgent", "high", "normal", "low"][n % 4],
  assigned_to: n === 2 ? uid(1) : null,
  channel: "web",
  first_response_due_at: "2026-12-11T10:00:00Z",
  first_response_status: "pending",
  resolve_due_at: "2026-12-14T10:00:00Z",
  resolve_status: "pending",
  rank: n,
  ...over,
});

export const ticketQueue = (items: unknown[]) => ({ items, next: null });

export const ticketMessage = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  author_type: id % 2 ? "customer" : "staff",
  body: `Message body ${id}`,
  created_at: ISO,
  mine: false,
  author_id: uid(700 + id),
  is_internal: false,
  ...over,
});

export const thread = (over: Record<string, unknown> = {}) => ({
  ticket: ticket(1),
  messages: [
    ticketMessage(1),
    ticketMessage(2),
    ticketMessage(3, {
      author_type: "staff",
      is_internal: true,
      body: "Internal note: check the courier",
    }),
  ],
  messages_next: null,
  ...over,
});

export const supportStaff = [
  { id: uid(1), name: "Asha Test" },
  { id: uid(2), name: "Ravi Test" },
  { id: uid(3), name: null },
];

// ----------------------------------------------------------------- grievances
export const gId = uid(800);

export const grievanceItem = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(800 + n),
  grievance_no: `G-100${n}`,
  status: "received",
  version: 0,
  against_type: "seller",
  source: "web_form",
  received_at: "2026-12-12T10:00:00Z",
  acknowledged_at: null,
  resolved_at: null,
  acknowledge_due_at: "2026-12-14T10:00:00Z",
  resolve_due_at: "2027-01-12T10:00:00Z",
  ack_overdue: false,
  resolve_overdue: false,
  assigned_to: null,
  ack_breached: false,
  resolve_breached: false,
  ...over,
});

export const grievanceQueue = (items: unknown[], breached = 0) => ({
  items,
  next: null,
  breached_count: breached,
});

export const grievanceDetail = (over: Record<string, unknown> = {}) => ({
  ...grievanceItem(0),
  complainant_name: "Asha Test",
  complainant_contact: "+919999900101",
  registered: false,
  nch_reference: null,
  seller_name: "Demo Seller",
  order_no: null,
  description: "Parcel came open",
  copy_sent_at: null,
  resolution: null,
  handled_by: null,
  breaches: [],
  next: [
    { to: "acknowledged", requires_reason: false },
    { to: "investigating", requires_reason: false },
    { to: "resolved", requires_reason: true },
    { to: "escalated", requires_reason: true },
    { to: "rejected", requires_reason: true },
  ],
  trail: [{ at: ISO, actor_id: uid(2), from: "received", to: "acknowledged", reason: "Seen" }],
  ...over,
});

// -------------------------------------------------------------------- reviews
export const reviewItem = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(1000 + n),
  product_id: uid(1100 + n),
  product_title: `Test lamp ${n}`,
  body: `Review body ${n}`,
  created_at: ISO,
  own_content: false,
  rating: 4,
  title: "Nice",
  language: "en",
  verified_purchase: true,
  media_count: 0,
  reviewer: "Asha T.",
  ...over,
});

export const reviewQueue = (items: unknown[]) => ({ total: items.length, items, next: null });

// ------------------------------------------------------------------------ cms
export const banner = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(1200 + n),
  image_path: `banners/${uid(1300 + n)}.webp`,
  alt_en: `Festival banner ${n}`,
  alt_hi: null,
  label_en: null,
  label_hi: null,
  link: "/search?q=lamp",
  is_active: n % 2 === 1,
  starts_at: null,
  ends_at: n === 1 ? "2026-12-31T00:00:00Z" : null,
  position: n,
  version: 1,
  live_now: n === 1,
  ...over,
});

export const collection = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(1400 + n),
  title_en: `Gift ideas ${n}`,
  title_hi: null,
  kind: n === 2 ? "deals" : "curated",
  is_active: n === 1,
  position: n,
  version: 1,
  item_count: 2,
  ...over,
});

export const cmsHome = (banners: unknown[], collections: unknown[]) => ({
  banners,
  collections,
  limits: { max_active_banners: 10, collection_max_items: 24 },
});

export const collectionDetail = (n = 1) => ({
  ...collection(n),
  items: [
    { product_id: uid(1500), title: "Test lamp", for_sale: true },
    { product_id: uid(1501), title: "Test vase", for_sale: false },
  ],
});

export const productHits = {
  items: [
    {
      product_id: uid(1502),
      title: "Test diya set",
      price_paise: 24900,
      in_stock: true,
      seller: "Demo Seller",
      image_path: null,
    },
    {
      product_id: uid(1500),
      title: "Test lamp",
      price_paise: 49900,
      in_stock: true,
      seller: "Demo Seller",
      image_path: null,
    },
  ],
};

// ------------------------------------------------------------ maker verification
export const makerItem = (n: number, over: Record<string, unknown> = {}) => ({
  id: uid(1600 + n),
  seller_id: uid(1700 + n),
  shop: `Demo Workshop ${n}`,
  method: "sample_review",
  status: "pending",
  requested_at: ISO,
  photos: 2,
  has_location: true,
  has_video_link: n === 1,
  badge_valid_to: null,
  version: 1,
  can_decide: n !== 2,
  ...over,
});

export const makerPage = (items: unknown[]) => ({ items, next: null });

export const makerDetail = (over: Record<string, unknown> = {}) => ({
  id: uid(1601),
  version: 1,
  status: "pending",
  method: "sample_review",
  note: "Hand made in our workshop",
  reason: null,
  requested_at: ISO,
  decided_at: null,
  badge_valid_to: null,
  seller: { id: uid(1701), shop: "Demo Workshop 1", slug: "demo-workshop-1", status: "approved" },
  photos: 2,
  location: { lat: 26.9, lng: 75.8, accuracy_m: 12 },
  video_link: { url: "https://video.example.test/watch/abc", host: "video.example.test" },
  can_decide: true,
  can_revoke: false,
  history: [
    {
      id: uid(1602),
      status: "failed",
      method: "sample_review",
      requested_at: "2026-11-01T10:00:00Z",
      decided_at: "2026-11-02T10:00:00Z",
      reason: "Photos too dark",
      badge_valid_to: null,
    },
  ],
  ...over,
});

// ---------------------------------------------------------- delivery exceptions
export const exId = uid(1800);

export const exceptionItem = (n: number, over: Record<string, unknown> = {}) => ({
  shipment_id: uid(1800 + n),
  order_id: uid(1900 + n),
  order_no: `KZ-TEST-000${n}`,
  seller_id: uid(2000 + n),
  seller_name: "Demo Seller",
  delivery_mode: n % 2 ? "SELF" : "PICKUP",
  status: n % 2 ? "delivery_failed" : "out_for_delivery",
  kind: n % 2 ? "delivery_failed" : "code_locked",
  opened_at: "2026-12-12T10:00:00Z",
  reason: n % 2 ? "Customer not at home" : null,
  retry_count: 1,
  otp_attempts: n % 2 ? null : 5,
  otp_max_attempts: n % 2 ? null : 5,
  locked_until: null,
  ...over,
});

export const exceptionQueue = (items: unknown[]) => ({ items, next: null });

export const exceptionDetail = (over: Record<string, unknown> = {}) => ({
  ...exceptionItem(1),
  code: {
    kind: "delivery_otp",
    attempts: 0,
    max_attempts: 5,
    locked_until: null,
    verified_at: null,
  },
  proof: null,
  timeline: [
    {
      from: "packed",
      to: "out_for_delivery",
      at: "2026-12-12T08:00:00Z",
      actor_role: "seller",
      reason: null,
    },
    {
      from: "out_for_delivery",
      to: "delivery_failed",
      at: "2026-12-12T10:00:00Z",
      actor_role: "seller",
      reason: "Customer not at home",
    },
  ],
  next: ["retry"],
  ...over,
});
