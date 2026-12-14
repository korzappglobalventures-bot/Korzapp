// UI-ONLY MOCK DATA — wire to RPC later
//
// Models `pricing.commission_rate` and `pricing.commission_rate_request` (docs/DBSCHEMA.md
// section 8, migration slot 0008, already built). A rate has no status column: whether it is
// scheduled, active or expired is derived from its `valid` range against the current time.

export type CommissionScope = "platform" | "category" | "category_band" | "product";
export type RateDisplayStatus = "scheduled" | "active" | "expired";
export type RateRequestStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface CommissionRate {
  id: string;
  scope: CommissionScope;
  scopeId: string;
  /** Display name for scopeId -- a mock-only convenience, not a schema column. */
  scopeLabel: string;
  rateBps: number;
  /** A time-limited promotional rate shown with a label chip; a mock-only display aid. */
  label: string | null;
  validFrom: string;
  /** null = open-ended (`upper_inf(valid)`). */
  validTo: string | null;
  noticeDays: number | null;
  createdBy: string;
  approvedBy: string;
}

export interface CommissionRateRequest {
  id: string;
  scope: CommissionScope;
  scopeId: string;
  scopeLabel: string;
  sellerName: string;
  currentBps: number;
  proposedBps: number;
  effectiveFrom: string;
  requestedBy: string;
  status: RateRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
}

export const CATEGORIES = [
  { id: "cat-groceries", label: "Groceries" },
  { id: "cat-electronics", label: "Electronics" },
  { id: "cat-handmade", label: "Handmade and crafts" },
  { id: "cat-apparel", label: "Apparel" },
  { id: "cat-home", label: "Home and kitchen" },
] as const;

export const PRODUCTS = [
  { id: "prod-silver-necklace", label: "Artisan Silver Necklace" },
  { id: "prod-clay-diya-set", label: "Hand-painted Clay Diya Set" },
  { id: "prod-wireless-earbuds", label: "Wireless Earbuds" },
] as const;

export const CATEGORY_BANDS = [
  { id: "band-0-500", label: "₹0 – ₹500" },
  { id: "band-500-plus", label: "₹500 and above" },
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_NOW = Date.parse("2026-12-14T09:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

export const PLATFORM_DEFAULT_RATE_ID = "rate-platform-default";

export const INITIAL_RATES: CommissionRate[] = [
  {
    id: PLATFORM_DEFAULT_RATE_ID,
    scope: "platform",
    scopeId: "platform",
    scopeLabel: "Platform default",
    rateBps: 100,
    label: null,
    validFrom: iso(BASE_NOW - 300 * DAY_MS),
    validTo: null,
    noticeDays: null,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-groceries-current",
    scope: "category",
    scopeId: "cat-groceries",
    scopeLabel: "Groceries",
    rateBps: 200,
    label: null,
    validFrom: iso(BASE_NOW - 60 * DAY_MS),
    validTo: null,
    noticeDays: 14,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-groceries-expired",
    scope: "category",
    scopeId: "cat-groceries",
    scopeLabel: "Groceries",
    rateBps: 250,
    label: null,
    validFrom: iso(BASE_NOW - 240 * DAY_MS),
    validTo: iso(BASE_NOW - 60 * DAY_MS),
    noticeDays: 14,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-electronics-current",
    scope: "category",
    scopeId: "cat-electronics",
    scopeLabel: "Electronics",
    rateBps: 350,
    label: null,
    validFrom: iso(BASE_NOW - 120 * DAY_MS),
    validTo: null,
    noticeDays: 14,
    createdBy: "Karan (Ops)",
    approvedBy: "Priya (Finance)",
  },
  {
    id: "rate-handmade-band-low",
    scope: "category_band",
    scopeId: "band-0-500",
    scopeLabel: "Handmade and crafts · ₹0 – ₹500",
    rateBps: 500,
    label: null,
    validFrom: iso(BASE_NOW - 45 * DAY_MS),
    validTo: null,
    noticeDays: 14,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-handmade-band-high",
    scope: "category_band",
    scopeId: "band-500-plus",
    scopeLabel: "Handmade and crafts · ₹500 and above",
    rateBps: 400,
    label: null,
    validFrom: iso(BASE_NOW - 45 * DAY_MS),
    validTo: null,
    noticeDays: 14,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-necklace-override",
    scope: "product",
    scopeId: "prod-silver-necklace",
    scopeLabel: "Artisan Silver Necklace",
    rateBps: 150,
    label: null,
    validFrom: iso(BASE_NOW - 20 * DAY_MS),
    validTo: null,
    noticeDays: null,
    createdBy: "Karan (Ops)",
    approvedBy: "Priya (Finance)",
  },
  {
    id: "rate-diwali-promo",
    scope: "category",
    scopeId: "cat-groceries",
    scopeLabel: "Groceries",
    rateBps: 150,
    label: "Diwali sale",
    validFrom: iso(BASE_NOW - 10 * DAY_MS),
    validTo: iso(BASE_NOW + 4 * DAY_MS),
    noticeDays: 3,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
  {
    id: "rate-apparel-scheduled",
    scope: "category",
    scopeId: "cat-apparel",
    scopeLabel: "Apparel",
    rateBps: 300,
    label: null,
    validFrom: iso(BASE_NOW + 14 * DAY_MS),
    validTo: null,
    noticeDays: 14,
    createdBy: "Priya (Finance)",
    approvedBy: "Karan (Ops)",
  },
];

export const INITIAL_REQUESTS: CommissionRateRequest[] = [
  {
    id: "req-0001",
    scope: "category",
    scopeId: "cat-home",
    scopeLabel: "Home and kitchen",
    sellerName: "Anand Kirana Store",
    currentBps: 100,
    proposedBps: 180,
    effectiveFrom: iso(BASE_NOW + 21 * DAY_MS),
    requestedBy: "Priya (Finance)",
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    note: null,
    createdAt: iso(BASE_NOW - 2 * DAY_MS),
  },
  {
    id: "req-0002",
    scope: "product",
    scopeId: "prod-wireless-earbuds",
    scopeLabel: "Wireless Earbuds",
    sellerName: "Modern Electronics",
    currentBps: 100,
    proposedBps: 220,
    effectiveFrom: iso(BASE_NOW + 18 * DAY_MS),
    requestedBy: "Karan (Ops)",
    status: "pending",
    decidedBy: null,
    decidedAt: null,
    note: null,
    createdAt: iso(BASE_NOW - 1 * DAY_MS),
  },
  {
    id: "req-0003",
    scope: "category",
    scopeId: "cat-apparel",
    scopeLabel: "Apparel",
    sellerName: "Shree Fabrics",
    currentBps: 100,
    proposedBps: 300,
    effectiveFrom: iso(BASE_NOW - 14 * DAY_MS),
    requestedBy: "Priya (Finance)",
    status: "approved",
    decidedBy: "Karan (Ops)",
    decidedAt: iso(BASE_NOW - 15 * DAY_MS),
    note: "Matches the category average after the seller survey.",
    createdAt: iso(BASE_NOW - 20 * DAY_MS),
  },
  {
    id: "req-0004",
    scope: "category",
    scopeId: "cat-electronics",
    scopeLabel: "Electronics",
    sellerName: "Modern Electronics",
    currentBps: 350,
    proposedBps: 150,
    effectiveFrom: iso(BASE_NOW - 10 * DAY_MS),
    requestedBy: "Karan (Ops)",
    status: "rejected",
    decidedBy: "Priya (Finance)",
    decidedAt: iso(BASE_NOW - 11 * DAY_MS),
    note: "Below the category floor the client set; not approved.",
    createdAt: iso(BASE_NOW - 16 * DAY_MS),
  },
  {
    id: "req-0005",
    scope: "product",
    scopeId: "prod-clay-diya-set",
    scopeLabel: "Hand-painted Clay Diya Set",
    sellerName: "Shree Fabrics",
    currentBps: 100,
    proposedBps: 120,
    effectiveFrom: iso(BASE_NOW + 30 * DAY_MS),
    requestedBy: "Priya (Finance)",
    status: "withdrawn",
    decidedBy: null,
    decidedAt: iso(BASE_NOW - 3 * DAY_MS),
    note: "Seller withdrew after the Diwali promotion covered the gap.",
    createdAt: iso(BASE_NOW - 7 * DAY_MS),
  },
];

export function deriveRateStatus(
  rate: CommissionRate,
  now: number = Date.now(),
): RateDisplayStatus {
  if (Date.parse(rate.validFrom) > now) return "scheduled";
  if (rate.validTo !== null && Date.parse(rate.validTo) <= now) return "expired";
  return "active";
}

/** `floor(selling_paise * rate_bps / 10000)`, the same placeholder formula as 0035 / `seller_earnings`. */
export function commissionPaise(sellingPaise: number, rateBps: number): number {
  return Math.floor((sellingPaise * rateBps) / 10000);
}

/** Illustrative only: GST on commission is 18% in the worked example at docs/DBSCHEMA.md section
 * 16 ("GST on fees 18%"), reused here, not invented; final treatment is [VERIFY — CA]. */
export const GST_ON_COMMISSION_BPS = 1800;
