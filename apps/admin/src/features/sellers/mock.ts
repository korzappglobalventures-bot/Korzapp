// UI-ONLY MOCK DATA — wire to RPC later
//
// Vocabulary grounded in the real, already-built schema (no invented business values):
// - `status` is the exact parties.seller.status CHECK list (docs/DBSCHEMA.md section 6); the
//   Directory only shows the post-KYC subset (applied/kyc_pending/kyc_info_needed/rejected sellers
//   live in the KYC queue, ../kyc, not here).
// - `segment` is parties.seller.tax_segment ('A' regular GST, 'B' composition, 'C' unregistered);
//   segment C has no GSTIN by schema (`check (tax_segment <> 'A' or gstin is not null)`), so
//   `gstinLast4` is null there.
// - `gstThresholdPct` reuses PRD section "Seller management and KYC queue": "turnover tracking per
//   PAN with an alert at ~80% of the GST threshold for Segment C" — shown only as a percentage,
//   never an invented rupee figure (the threshold amount itself is undecided, `[VERIFY — CA]`).
// - `verifiedMaker` / `makerBadgeValidTo` mirror parties.seller_maker_verification
//   (status 'passed', badge_valid_to).
// - `commissionOverride` mirrors pricing.commission_rate scope='product' (there is no 'seller'
//   scope in the real schema; an override is always tied to one of the seller's products, approved
//   by someone other than whoever requested it — approved_by is distinct from created_by).
// - The onboarding funnel stage names and the field-agent visit log come from PRD "Seller Success
//   console": "funnel (lead → KYC → first listing → live with 5 products → first sale)".

export type SellerStatus = "approved" | "live" | "warned" | "on_hold" | "suspended" | "closed";
export type SellerSegment = "A" | "B" | "C";

export interface SellerHistoryEntry {
  id: string;
  kind: "warning" | "on_hold" | "suspended" | "reinstated" | "maker_verified";
  reason: string;
  by: string;
  at: string;
}

export interface CommissionOverride {
  label: string;
  rateBps: number;
  approvedBy: string;
}

export interface Seller {
  sellerId: string;
  displayName: string;
  legalName: string;
  slug: string;
  homeCity: string;
  segment: SellerSegment;
  status: SellerStatus;
  gstinLast4: string | null;
  udyamLast4: string | null;
  panLast4: string;
  bankLast4: string | null;
  verifiedMaker: boolean;
  makerBadgeValidTo: string | null;
  gstThresholdPct: number | null;
  commissionOverride: CommissionOverride | null;
  createdAt: string;
  history: SellerHistoryEntry[];
}

export interface FieldVisit {
  id: string;
  sellerId: string;
  sellerName: string;
  agentName: string;
  visitedAt: string;
  purpose: "assisted_onboarding" | "listing_help" | "cohort_training" | "follow_up";
  outcome: string;
  notes: string;
}

export interface OnboardingFunnel {
  lead: number;
  kyc: number;
  firstListing: number;
  live5Plus: number;
  firstSale: number;
}

const iso = (daysFromNow: number) =>
  new Date(Date.parse("2026-12-14T09:00:00Z") + daysFromNow * 86_400_000).toISOString();

export const INITIAL_SELLERS: Seller[] = [
  {
    sellerId: "seller-0001",
    displayName: "Anand Kirana Store",
    legalName: "Anand Kirana Store",
    slug: "anand-kirana-store",
    homeCity: "Jaipur",
    segment: "C",
    status: "live",
    gstinLast4: null,
    udyamLast4: "9012",
    panLast4: "1234",
    bankLast4: "5678",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: 82,
    commissionOverride: null,
    createdAt: iso(-210),
    history: [],
  },
  {
    sellerId: "seller-0002",
    displayName: "Modern Electronics",
    legalName: "Modern Electronics Pvt Ltd",
    slug: "modern-electronics",
    homeCity: "Jaipur",
    segment: "A",
    status: "live",
    gstinLast4: "4321",
    udyamLast4: null,
    panLast4: "2345",
    bankLast4: "6789",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: null,
    commissionOverride: { label: "Wireless Earbuds", rateBps: 220, approvedBy: "Priya Nair" },
    createdAt: iso(-190),
    history: [],
  },
  {
    sellerId: "seller-0003",
    displayName: "Shree Fabrics",
    legalName: "Shree Fabrics",
    slug: "shree-fabrics",
    homeCity: "Jaipur",
    segment: "B",
    status: "approved",
    gstinLast4: "7788",
    udyamLast4: "3344",
    panLast4: "3456",
    bankLast4: "7890",
    verifiedMaker: true,
    makerBadgeValidTo: iso(170),
    gstThresholdPct: null,
    commissionOverride: null,
    createdAt: iso(-160),
    history: [
      {
        id: "hist-0003-1",
        kind: "maker_verified",
        reason: "Field visit confirmed in-house weaving; sample review passed.",
        by: "Meena Joshi",
        at: iso(-40),
      },
    ],
  },
  {
    sellerId: "seller-0004",
    displayName: "Rajasthani Handloom Co-op",
    legalName: "Rajasthani Handloom Cooperative Society",
    slug: "rajasthani-handloom-co-op",
    homeCity: "Jodhpur",
    segment: "C",
    status: "warned",
    gstinLast4: null,
    udyamLast4: "5566",
    panLast4: "4567",
    bankLast4: "8901",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: 65,
    commissionOverride: null,
    createdAt: iso(-140),
    history: [
      {
        id: "hist-0004-1",
        kind: "warning",
        reason: "Three orders dispatched late without a made-to-order lead time set.",
        by: "You (Admin)",
        at: iso(-12),
      },
    ],
  },
  {
    sellerId: "seller-0005",
    displayName: "Jaipur Blue Pottery Studio",
    legalName: "Jaipur Blue Pottery Studio",
    slug: "jaipur-blue-pottery-studio",
    homeCity: "Jaipur",
    segment: "C",
    status: "on_hold",
    gstinLast4: null,
    udyamLast4: "6677",
    panLast4: "5678",
    bankLast4: "9012",
    verifiedMaker: true,
    makerBadgeValidTo: iso(80),
    gstThresholdPct: 91,
    commissionOverride: null,
    createdAt: iso(-300),
    history: [
      {
        id: "hist-0005-1",
        kind: "on_hold",
        reason: "Turnover is past the Segment C GST threshold alert; awaiting GSTIN upgrade.",
        by: "You (Admin)",
        at: iso(-5),
      },
    ],
  },
  {
    sellerId: "seller-0006",
    displayName: "Desert Rose Cosmetics",
    legalName: "Desert Rose Cosmetics Pvt Ltd",
    slug: "desert-rose-cosmetics",
    homeCity: "Jaipur",
    segment: "A",
    status: "suspended",
    gstinLast4: "1122",
    udyamLast4: null,
    panLast4: "6789",
    bankLast4: "0123",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: null,
    commissionOverride: null,
    createdAt: iso(-400),
    history: [
      {
        id: "hist-0006-1",
        kind: "warning",
        reason: "Repeated not-as-described complaints on skincare listings.",
        by: "You (Admin)",
        at: iso(-70),
      },
      {
        id: "hist-0006-2",
        kind: "suspended",
        reason: "BIS certificate for cosmetics could not be verified on reinspection.",
        by: "You (Admin)",
        at: iso(-20),
      },
    ],
  },
  {
    sellerId: "seller-0007",
    displayName: "Heritage Wood Crafts",
    legalName: "Heritage Wood Crafts",
    slug: "heritage-wood-crafts",
    homeCity: "Jodhpur",
    segment: "B",
    status: "closed",
    gstinLast4: "3344",
    udyamLast4: "7788",
    panLast4: "7890",
    bankLast4: "1234",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: null,
    commissionOverride: null,
    createdAt: iso(-500),
    history: [
      {
        id: "hist-0007-1",
        kind: "suspended",
        reason: "Seller requested account closure; no pending orders.",
        by: "You (Admin)",
        at: iso(-100),
      },
    ],
  },
  {
    sellerId: "seller-0008",
    displayName: "Spice Route Foods",
    legalName: "Spice Route Foods LLP",
    slug: "spice-route-foods",
    homeCity: "Jaipur",
    segment: "A",
    status: "live",
    gstinLast4: "5566",
    udyamLast4: null,
    panLast4: "8901",
    bankLast4: "2345",
    verifiedMaker: true,
    makerBadgeValidTo: iso(260),
    gstThresholdPct: null,
    commissionOverride: null,
    createdAt: iso(-230),
    history: [],
  },
  {
    sellerId: "seller-0009",
    displayName: "Little Looms",
    legalName: "Little Looms",
    slug: "little-looms",
    homeCity: "Jaipur",
    segment: "C",
    status: "approved",
    gstinLast4: null,
    udyamLast4: "8899",
    panLast4: "9012",
    bankLast4: "3456",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: 38,
    commissionOverride: null,
    createdAt: iso(-30),
    history: [],
  },
  {
    sellerId: "seller-0010",
    displayName: "Sunrise Leather Works",
    legalName: "Sunrise Leather Works",
    slug: "sunrise-leather-works",
    homeCity: "Jodhpur",
    segment: "B",
    status: "live",
    gstinLast4: "9900",
    udyamLast4: "1100",
    panLast4: "0123",
    bankLast4: "4567",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: null,
    commissionOverride: { label: "Leather Messenger Bag", rateBps: 180, approvedBy: "Arjun Mehta" },
    createdAt: iso(-180),
    history: [],
  },
  {
    sellerId: "seller-0011",
    displayName: "Thar Textiles",
    legalName: "Thar Textiles Pvt Ltd",
    slug: "thar-textiles",
    homeCity: "Jodhpur",
    segment: "A",
    status: "warned",
    gstinLast4: "2233",
    udyamLast4: null,
    panLast4: "1235",
    bankLast4: "5678",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: null,
    commissionOverride: null,
    createdAt: iso(-150),
    history: [
      {
        id: "hist-0011-1",
        kind: "warning",
        reason: "Self-delivery SLA ladder: two breaches within 30 days.",
        by: "You (Admin)",
        at: iso(-8),
      },
    ],
  },
  {
    sellerId: "seller-0012",
    displayName: "Golden Thread Embroidery",
    legalName: "Golden Thread Embroidery",
    slug: "golden-thread-embroidery",
    homeCity: "Jaipur",
    segment: "C",
    status: "live",
    gstinLast4: null,
    udyamLast4: "4455",
    panLast4: "2346",
    bankLast4: "6780",
    verifiedMaker: false,
    makerBadgeValidTo: null,
    gstThresholdPct: 79,
    commissionOverride: null,
    createdAt: iso(-90),
    history: [],
  },
];

export const ONBOARDING_FUNNEL: OnboardingFunnel = {
  lead: 86,
  kyc: 54,
  firstListing: 41,
  live5Plus: 29,
  firstSale: 18,
};

export const INITIAL_VISITS: FieldVisit[] = [
  {
    id: "visit-0001",
    sellerId: "seller-0001",
    sellerName: "Anand Kirana Store",
    agentName: "Meena Joshi",
    visitedAt: iso(-3),
    purpose: "assisted_onboarding",
    outcome: "KYC documents collected",
    notes: "GSTIN not applicable (Segment C); enrolment number submitted for verification.",
  },
  {
    id: "visit-0002",
    sellerId: "seller-0004",
    sellerName: "Rajasthani Handloom Co-op",
    agentName: "Meena Joshi",
    visitedAt: iso(-10),
    purpose: "listing_help",
    outcome: "Five listings published",
    notes: "Helped set made-to-order lead times for handloom sarees.",
  },
  {
    id: "visit-0003",
    sellerId: "seller-0009",
    sellerName: "Little Looms",
    agentName: "Arjun Mehta",
    visitedAt: iso(-18),
    purpose: "assisted_onboarding",
    outcome: "Application submitted",
    notes: "First-time smartphone user; agent typed the listing details from a voice note.",
  },
  {
    id: "visit-0004",
    sellerId: "seller-0012",
    sellerName: "Golden Thread Embroidery",
    agentName: "Arjun Mehta",
    visitedAt: iso(-25),
    purpose: "cohort_training",
    outcome: "Attended photography workshop",
    notes: "Cohort session with three other sellers on product photography basics.",
  },
  {
    id: "visit-0005",
    sellerId: "seller-0005",
    sellerName: "Jaipur Blue Pottery Studio",
    agentName: "Meena Joshi",
    visitedAt: iso(-33),
    purpose: "follow_up",
    outcome: "Maker verification passed",
    notes: "Sample review confirmed in-house glazing and firing.",
  },
  {
    id: "visit-0006",
    sellerId: "seller-0003",
    sellerName: "Shree Fabrics",
    agentName: "Meena Joshi",
    visitedAt: iso(-45),
    purpose: "listing_help",
    outcome: "Live with 7 products",
    notes: "Reached the live-with-5-products funnel stage ahead of schedule.",
  },
  {
    id: "visit-0007",
    sellerId: "seller-0010",
    sellerName: "Sunrise Leather Works",
    agentName: "Arjun Mehta",
    visitedAt: iso(-52),
    purpose: "follow_up",
    outcome: "First sale confirmed",
    notes: "First order dispatched on time; coached on packaging for leather goods.",
  },
  {
    id: "visit-0008",
    sellerId: "seller-0008",
    sellerName: "Spice Route Foods",
    agentName: "Meena Joshi",
    visitedAt: iso(-60),
    purpose: "assisted_onboarding",
    outcome: "FSSAI licence verified",
    notes: "Visited the kitchen; packaged-food labelling checked against the sample pack.",
  },
];

export interface SellerFilters {
  status: SellerStatus | undefined;
  segment: SellerSegment | undefined;
  q: string | undefined;
}

function matchesQuery(s: Seller, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (needle === "") return true;
  return s.displayName.toLowerCase().includes(needle) || s.legalName.toLowerCase().includes(needle);
}

export function listSellers(
  filters: SellerFilters,
  offset: number,
  limit: number,
): { items: Seller[]; total: number } {
  const filtered = INITIAL_SELLERS.filter(
    (s) =>
      (filters.status === undefined || s.status === filters.status) &&
      (filters.segment === undefined || s.segment === filters.segment) &&
      matchesQuery(s, filters.q ?? ""),
  );
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getMockSeller(sellerId: string): Seller | null {
  const found = INITIAL_SELLERS.find((s) => s.sellerId === sellerId);
  return found ? structuredClone(found) : null;
}

export function listFieldVisits(
  offset: number,
  limit: number,
): { items: FieldVisit[]; total: number } {
  return { items: INITIAL_VISITS.slice(offset, offset + limit), total: INITIAL_VISITS.length };
}

export function isGstThresholdAlert(s: Seller): boolean {
  return s.gstThresholdPct !== null && s.gstThresholdPct >= 80;
}
