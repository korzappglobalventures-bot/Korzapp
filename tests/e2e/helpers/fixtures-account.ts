import { SELLER_ID, sellerBase } from "./fixtures-seller";

// Fake, low-entropy answers for the seller "account" screens (More, store profile, delivery settings, maker,
// support, reviews, onboarding, NoAccess). Shapes follow the app's own zod parsers (apps/seller/src/features/*/schema.ts).
// Never a real database: see mock-backend.ts.

export { SELLER_ID, sellerBase };
export const ISO = "2026-12-10T10:00:00Z";
export const uuid = (n: number) =>
  `00000000-0000-4000-8000-0000000009${String(n).padStart(2, "0")}`;

// ---- store profile (api.get_my_store) ----
export const store = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_ID,
  display_name: "Test Store",
  slug: "test-store",
  status: "approved",
  logo_path: null,
  description: "A small test shop.",
  maker_story: "Made by hand in a test workshop.",
  grievance: { name: "Test Person", phone: "9999900001", email: "test@example.com" },
  version: 1,
  can_edit: true,
  updated_at: ISO,
  ...over,
});

// ---- delivery settings (api.get_delivery_settings) + pickup address (api.get_pickup_address) ----
export const zone = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  name: `Test zone ${n}`,
  pincodes: ["110001", "110002"],
  fee_paise: 4000,
  active: true,
  ...over,
});

export const delivery = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_ID,
  self_enabled: true,
  pickup_enabled: true,
  self_fee_paise: 3000,
  self_free_above_paise: 50000,
  pickup_hours: {
    mon: { open: "10:00", close: "18:00" },
    tue: { open: "10:00", close: "18:00" },
    wed: null,
    thu: null,
    fri: null,
    sat: null,
    sun: null,
  },
  self_fee_cap_paise: null,
  zone_count: 1,
  cutoff_time: "16:00",
  slots: [{ label: "Morning", from: "09:00", to: "13:00" }],
  zones: [zone(1), zone(2, { active: false, fee_paise: null })],
  fee_cap_is_tbd: true,
  has_pickup_address: true,
  version: 1,
  can_edit: true,
  ...over,
});

export const pickup = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_ID,
  label: "Workshop",
  address: { line1: "1 Test Lane", city: "Testville", state_code: "27", state: "Maharashtra" },
  pincode: "400001",
  version: 1,
  has_address: true,
  can_edit: true,
  updated_at: ISO,
  ...over,
});

// ---- maker (api.my_maker_verification) ----
export const maker = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_ID,
  state: "not_requested",
  expiring: false,
  badge_valid_to: null,
  renewal_window_days: 30,
  open_request: null,
  last_decision: null,
  can_request: true,
  ...over,
});

// ---- support (api.list_my_tickets / get_ticket) ----
export const ticket = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  ticket_no: `T-TEST-00${n}`,
  category: "order",
  subject: `Test subject ${n}`,
  status: "open",
  order_id: null,
  order_no: null,
  created_at: ISO,
  ...over,
});
export const tickets = (items: ReturnType<typeof ticket>[]) => ({ items, next: null });
export const thread = (t: ReturnType<typeof ticket>) => ({
  ticket: t,
  messages: [
    { id: 1, author_type: "seller", body: "Hello, I need help.", created_at: ISO, mine: true },
    {
      id: 2,
      author_type: "staff",
      body: "Thanks, we are looking.",
      created_at: "2026-12-10T11:00:00Z",
      mine: false,
    },
  ],
  messages_next: null,
});

// ---- reviews (api.seller_reviews / seller_questions) ----
export const review = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  product_id: uuid(50 + n),
  product_title: `Test lamp ${n}`,
  rating: 4,
  title: "Nice",
  body: "Works well.",
  language: "en",
  status: "published",
  created_at: ISO,
  seller_reply: null,
  seller_replied_at: null,
  reviewer: "Asha",
  ...over,
});
export const reviewsPage = (items: ReturnType<typeof review>[]) => ({ items, next: null });
export const question = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(70 + n),
  product_id: uuid(50 + n),
  product_title: `Test lamp ${n}`,
  body: "Does it come in blue?",
  created_at: ISO,
  answers: 0,
  ...over,
});
export const questionsPage = (items: ReturnType<typeof question>[]) => ({ items, next: null });

// ---- onboarding (api.get_my_application) ----
export const application = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER_ID,
  status: "applied",
  version: 1,
  display_name: "Test Store",
  legal_name: null,
  tax_segment: "A",
  home_state_code: "27",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: null,
  bank: null,
  warehouse: null,
  documents: [],
  required_documents: ["pan", "gst_certificate"],
  missing: ["legal_name", "pan", "gstin", "consent", "document:pan"],
  consent: { recorded: false, at: null },
  info_request: null,
  decision: null,
  can_edit: true,
  can_submit: false,
  ...over,
});

/** Everything filled in, ready to submit (all five steps done). */
export const applicationComplete = (over: Record<string, unknown> = {}) =>
  application({
    legal_name: "Test Legal Name",
    gstin: "27AAAAA0000A1Z5",
    pan_last4: "1234",
    bank: { holder: "Test Holder", ifsc: "TEST0000001", account_last4: "6789", status: "pending" },
    warehouse: {
      label: "Workshop",
      address: { line1: "1 Test Lane", city: "Testville" },
      pincode: "400001",
    },
    documents: [
      { id: uuid(80), doc_type: "pan", status: "uploaded", reason: null, created_at: ISO },
      {
        id: uuid(81),
        doc_type: "gst_certificate",
        status: "verified",
        reason: null,
        created_at: ISO,
      },
      {
        id: uuid(82),
        doc_type: "udyam",
        status: "rejected",
        reason: "Blurry scan",
        created_at: ISO,
      },
    ],
    missing: ["consent"],
    can_submit: true,
    ...over,
  });

export const encryptReply = { enc: "ZmFrZS1jaXBoZXJ0ZXh0", last4: "6789", key_id: "dev-1" };
