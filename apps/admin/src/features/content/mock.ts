// UI-ONLY MOCK DATA — wire to RPC later
//
// Covers the PRD §4.3 "Content and CMS" items that /cms (growth.home_banner/collection, a
// real-backend desk another session built) does not: static/legal pages, FAQs and
// notification templates (docs/03-PRD.md line 249: "Home layout, static and legal pages
// (versioned), FAQs, notification templates"). docs/DBSCHEMA.md has no static_page,
// legal_page, faq or notify_template schema -- none of this is built, so every row here is a
// fabricated fixture, not a real version history. As with every other mock.ts this batch, the
// view component owns all mutation in local state; these functions only ever return a fresh
// clone of the fixtures.
//
// The /compliance desk already shows a read-only Policy Versions table (its own PolicyKey
// type) for DPDP/audit purposes. This screen is the separate, editable "Static & Legal Pages"
// desk from the PRD's Content-and-CMS line (Edit Page / Publish Version), so it keeps its own
// self-contained fixtures rather than importing compliance's -- the apparent overlap in page
// names is real and is called out here, not hidden.

const BASE_NOW = Date.now();
const DAY_MS = 86_400_000;
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

export type ContentPageKey =
  "terms" | "privacy" | "returns" | "shipping" | "seller_agreement" | "grievance";

export type ContentPageStatus = "draft" | "published";

export interface ContentPageVersion {
  id: string;
  pageKey: ContentPageKey;
  version: number;
  status: ContentPageStatus;
  body: string;
  updatedAt: string;
  updatedBy: string;
}

const INITIAL_PAGES: ContentPageVersion[] = [
  {
    id: "page-terms",
    pageKey: "terms",
    version: 3,
    status: "published",
    body: "Terms of Use — draft placeholder body text.",
    updatedAt: iso(-40 * DAY_MS),
    updatedBy: "ops_admin",
  },
  {
    id: "page-privacy",
    pageKey: "privacy",
    version: 2,
    status: "published",
    body: "Privacy Notice — draft placeholder body text.",
    updatedAt: iso(-55 * DAY_MS),
    updatedBy: "compliance_officer",
  },
  {
    id: "page-returns",
    pageKey: "returns",
    version: 1,
    status: "draft",
    body: "Returns Policy — draft placeholder body text, not yet published.",
    updatedAt: iso(-2 * DAY_MS),
    updatedBy: "ops_admin",
  },
  {
    id: "page-shipping",
    pageKey: "shipping",
    version: 1,
    status: "published",
    body: "Shipping Policy — draft placeholder body text.",
    updatedAt: iso(-90 * DAY_MS),
    updatedBy: "ops_admin",
  },
  {
    id: "page-seller-agreement",
    pageKey: "seller_agreement",
    version: 4,
    status: "published",
    body: "Seller Agreement — draft placeholder body text.",
    updatedAt: iso(-12 * DAY_MS),
    updatedBy: "compliance_officer",
  },
  {
    id: "page-grievance",
    pageKey: "grievance",
    version: 2,
    status: "draft",
    body: "Grievance Page — draft placeholder body text, pending republish.",
    updatedAt: iso(-DAY_MS),
    updatedBy: "grievance_officer",
  },
];

export function listContentPages(): ContentPageVersion[] {
  return structuredClone(INITIAL_PAGES);
}

// --- FAQs ---

export interface FaqRow {
  id: string;
  category: string;
  question: string;
  answer: string;
  updatedAt: string;
}

const INITIAL_FAQS: FaqRow[] = [
  {
    id: "faq-1",
    category: "orders",
    question: "How do I track my order?",
    answer: "Open Orders from your account and select the order to see its timeline.",
    updatedAt: iso(-10 * DAY_MS),
  },
  {
    id: "faq-2",
    category: "orders",
    question: "Can I change my delivery address after placing an order?",
    answer: "Yes, once before the order is dispatched, from the order's timeline screen.",
    updatedAt: iso(-9 * DAY_MS),
  },
  {
    id: "faq-3",
    category: "returns",
    question: "How do I return an item?",
    answer: "Raise a return request from the order page within the return window.",
    updatedAt: iso(-20 * DAY_MS),
  },
  {
    id: "faq-4",
    category: "payments",
    question: "What payment methods are accepted?",
    answer: "Cash on delivery and prepaid online payment, where the seller offers it.",
    updatedAt: iso(-30 * DAY_MS),
  },
  {
    id: "faq-5",
    category: "sellers",
    question: "How do I become a seller on Korza?",
    answer: "Apply through seller onboarding; KYC review follows before you can list.",
    updatedAt: iso(-60 * DAY_MS),
  },
  {
    id: "faq-6",
    category: "account",
    question: "How do I delete my account?",
    answer: "Request erasure from Account > Privacy; it runs after a cooling-off period.",
    updatedAt: iso(-5 * DAY_MS),
  },
];

export function listFaqs(): FaqRow[] {
  return structuredClone(INITIAL_FAQS);
}

// --- Notification templates ---

export type NotificationChannel = "whatsapp" | "sms";

export interface NotificationTemplate {
  id: string;
  key: string;
  channel: NotificationChannel;
  bodyEn: string;
  bodyHi: string;
  updatedAt: string;
}

const INITIAL_TEMPLATES: NotificationTemplate[] = [
  {
    id: "tpl-order-confirmed",
    key: "order_confirmed",
    channel: "whatsapp",
    bodyEn: "Your Korza order #{order_id} is confirmed and will arrive soon.",
    bodyHi: "आपका Korza ऑर्डर #{order_id} पुष्ट हो गया है और जल्द पहुँचेगा।",
    updatedAt: iso(-70 * DAY_MS),
  },
  {
    id: "tpl-order-dispatched",
    key: "order_dispatched",
    channel: "sms",
    bodyEn: "Your order #{order_id} has been dispatched. Track it in the app.",
    bodyHi: "आपका ऑर्डर #{order_id} भेज दिया गया है। ऐप में ट्रैक करें।",
    updatedAt: iso(-65 * DAY_MS),
  },
  {
    id: "tpl-otp-login",
    key: "otp_login",
    channel: "sms",
    bodyEn: "{otp} is your Korza login code. Do not share it with anyone.",
    bodyHi: "{otp} आपका Korza लॉगिन कोड है। इसे किसी से साझा न करें।",
    updatedAt: iso(-80 * DAY_MS),
  },
  {
    id: "tpl-seller-kyc-approved",
    key: "seller_kyc_approved",
    channel: "whatsapp",
    bodyEn: "Your seller KYC is approved. You can now list products on Korza.",
    bodyHi: "आपकी विक्रेता KYC मंज़ूर हो गई है। अब आप Korza पर प्रोडक्ट लिस्ट कर सकते हैं।",
    updatedAt: iso(-50 * DAY_MS),
  },
  {
    id: "tpl-return-approved",
    key: "return_approved",
    channel: "whatsapp",
    bodyEn: "Your return request for order #{order_id} is approved.",
    bodyHi: "ऑर्डर #{order_id} के लिए आपका रिटर्न अनुरोध मंज़ूर हो गया है।",
    updatedAt: iso(-15 * DAY_MS),
  },
];

export function listNotificationTemplates(): NotificationTemplate[] {
  return structuredClone(INITIAL_TEMPLATES);
}
