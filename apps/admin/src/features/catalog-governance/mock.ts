// UI-ONLY MOCK DATA — wire to RPC later
//
// Vocabulary grounded in the real, already-built schema (no invented business values):
// - Categories mirror catalog.category (docs/DBSCHEMA.md section 7): `wave` is the real
//   `between 1 and 3` CHECK — there is no "All-India" category wave (that is a platform-wide
//   milestone, PRD "Phase key", unrelated to this column; see Batch 8).
//   `requiredLicences` reuses the column's own comment examples (fssai, drug licence) plus the
//   PRD "Category waves and gates" list (FSSAI, BIS, cosmetics, Legal Metrology).
// - Attribute templates mirror catalog.attribute (category_id, code, label, type, enum_values,
//   required, filterable).
// - HSN rates mirror catalog.hsn_rate: effective-dated (`valid` range), `rate_bps` 0-2800,
//   `cess_bps`, and `approved_by is distinct from created_by` (maker-checker; a new row may start
//   with no approver, same as pricing.commission_rate in ../fees/mock.ts).
// - "Takedowns & Keywords" is PRD "Catalog governance and moderation": "banned keywords,
//   moderation queue sorted by risk, duplicate merge, IP and counterfeit takedown desk" — this
//   desk is listed as PRD scope but has no migration yet (CLAUDE.md "Not built"), so its shape
//   here is a reasonable UI-only mock, not a schema mirror.

export type CategoryWave = 1 | 2 | 3;

export interface Category {
  id: string;
  parentId: string | null;
  slug: string;
  name: string;
  wave: CategoryWave;
  requiredLicences: string[];
  restricted: boolean;
  active: boolean;
}

export type AttributeType = "text" | "number" | "enum" | "bool";

export interface AttributeTemplate {
  id: string;
  categoryId: string;
  code: string;
  label: string;
  type: AttributeType;
  enumValues: string[] | null;
  required: boolean;
  filterable: boolean;
}

export interface HsnRate {
  id: string;
  hsnCode: string;
  label: string;
  rateBps: number;
  cessBps: number;
  validFrom: string;
  validTo: string | null;
  sourceRef: string | null;
  createdBy: string;
  approvedBy: string | null;
}

export type HsnRateStatus = "scheduled" | "active" | "expired";

export type KeywordClaimType = "gi_tag" | "handloom" | "handmade" | "medical_claim" | "other";

export interface BannedKeyword {
  id: string;
  term: string;
  claimType: KeywordClaimType;
  action: "blocked" | "flagged";
  addedBy: string;
  addedAt: string;
}

export type TakedownKind = "duplicate_merge" | "ip_counterfeit";
export type TakedownStatus = "open" | "action_taken" | "dismissed";

export interface TakedownCase {
  id: string;
  kind: TakedownKind;
  listingTitle: string;
  sellerName: string;
  reporter: string;
  reason: string;
  evidenceNote: string;
  mergeIntoListingTitle: string | null;
  status: TakedownStatus;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
}

const iso = (daysFromNow: number) =>
  new Date(Date.parse("2026-12-14T09:00:00Z") + daysFromNow * 86_400_000).toISOString();

export const INITIAL_CATEGORIES: Category[] = [
  {
    id: "cat-groceries",
    parentId: null,
    slug: "groceries",
    name: "Groceries",
    wave: 1,
    requiredLicences: [],
    restricted: false,
    active: true,
  },
  {
    id: "cat-groceries-packaged",
    parentId: "cat-groceries",
    slug: "groceries-packaged-foods",
    name: "Packaged foods",
    wave: 1,
    requiredLicences: ["fssai"],
    restricted: false,
    active: true,
  },
  {
    id: "cat-electronics",
    parentId: null,
    slug: "electronics",
    name: "Electronics",
    wave: 1,
    requiredLicences: [],
    restricted: false,
    active: true,
  },
  {
    id: "cat-electronics-audio",
    parentId: "cat-electronics",
    slug: "electronics-audio-earbuds",
    name: "Audio and earbuds",
    wave: 2,
    requiredLicences: ["bis"],
    restricted: false,
    active: true,
  },
  {
    id: "cat-handmade",
    parentId: null,
    slug: "handmade-and-crafts",
    name: "Handmade and crafts",
    wave: 1,
    requiredLicences: [],
    restricted: false,
    active: true,
  },
  {
    id: "cat-handmade-textiles",
    parentId: "cat-handmade",
    slug: "handloom-textiles",
    name: "Handloom textiles",
    wave: 1,
    requiredLicences: [],
    restricted: true,
    active: true,
  },
  {
    id: "cat-apparel",
    parentId: null,
    slug: "apparel",
    name: "Apparel",
    wave: 2,
    requiredLicences: ["legal_metrology"],
    restricted: false,
    active: true,
  },
  {
    id: "cat-cosmetics",
    parentId: null,
    slug: "cosmetics-and-personal-care",
    name: "Cosmetics and personal care",
    wave: 3,
    requiredLicences: ["bis", "cosmetics_licence"],
    restricted: true,
    active: true,
  },
];

export const INITIAL_ATTRIBUTES: AttributeTemplate[] = [
  {
    id: "attr-0001",
    categoryId: "cat-groceries-packaged",
    code: "net_weight_g",
    label: "Net weight (g)",
    type: "number",
    enumValues: null,
    required: true,
    filterable: true,
  },
  {
    id: "attr-0002",
    categoryId: "cat-groceries-packaged",
    code: "fssai_licence_no",
    label: "FSSAI licence number",
    type: "text",
    enumValues: null,
    required: true,
    filterable: false,
  },
  {
    id: "attr-0003",
    categoryId: "cat-groceries-packaged",
    code: "is_organic",
    label: "Organic",
    type: "bool",
    enumValues: null,
    required: false,
    filterable: true,
  },
  {
    id: "attr-0004",
    categoryId: "cat-electronics-audio",
    code: "connectivity",
    label: "Connectivity",
    type: "enum",
    enumValues: ["Wired", "Bluetooth", "True Wireless"],
    required: true,
    filterable: true,
  },
  {
    id: "attr-0005",
    categoryId: "cat-electronics-audio",
    code: "battery_life_hours",
    label: "Battery life (hours)",
    type: "number",
    enumValues: null,
    required: false,
    filterable: true,
  },
  {
    id: "attr-0006",
    categoryId: "cat-handmade-textiles",
    code: "material",
    label: "Material",
    type: "enum",
    enumValues: ["Cotton", "Silk", "Wool", "Blended"],
    required: true,
    filterable: true,
  },
  {
    id: "attr-0007",
    categoryId: "cat-handmade-textiles",
    code: "handmade_claim",
    label: "Handmade claim",
    type: "bool",
    enumValues: null,
    required: true,
    filterable: false,
  },
];

export const INITIAL_HSN_RATES: HsnRate[] = [
  {
    id: "hsn-1006",
    hsnCode: "1006",
    label: "Rice",
    rateBps: 0,
    cessBps: 0,
    validFrom: iso(-300),
    validTo: null,
    sourceRef: "CA master v1",
    createdBy: "Priya Nair",
    approvedBy: "You (Admin)",
  },
  {
    id: "hsn-2106",
    hsnCode: "2106",
    label: "Food preparations",
    rateBps: 1200,
    cessBps: 0,
    validFrom: iso(-300),
    validTo: null,
    sourceRef: "CA master v1",
    createdBy: "Priya Nair",
    approvedBy: "You (Admin)",
  },
  {
    id: "hsn-6101",
    hsnCode: "6101",
    label: "Apparel, knitted outerwear",
    rateBps: 500,
    cessBps: 0,
    validFrom: iso(-120),
    validTo: null,
    sourceRef: "CA master v1",
    createdBy: "Arjun Mehta",
    approvedBy: null,
  },
  {
    id: "hsn-8518",
    hsnCode: "8518",
    label: "Headphones and earphones",
    rateBps: 1800,
    cessBps: 0,
    validFrom: iso(-200),
    validTo: null,
    sourceRef: "CA master v1",
    createdBy: "Priya Nair",
    approvedBy: "You (Admin)",
  },
  {
    id: "hsn-3304",
    hsnCode: "3304",
    label: "Cosmetic and skincare preparations",
    rateBps: 1800,
    cessBps: 0,
    validFrom: iso(21),
    validTo: null,
    sourceRef: "CA master v2 draft",
    createdBy: "Arjun Mehta",
    approvedBy: null,
  },
  {
    id: "hsn-5007",
    hsnCode: "5007",
    label: "Woven silk fabric",
    rateBps: 500,
    cessBps: 0,
    validFrom: iso(-400),
    validTo: iso(-90),
    sourceRef: "CA master v1",
    createdBy: "Priya Nair",
    approvedBy: "You (Admin)",
  },
];

export const INITIAL_KEYWORDS: BannedKeyword[] = [
  {
    id: "kw-0001",
    term: "GI tag",
    claimType: "gi_tag",
    action: "blocked",
    addedBy: "You (Admin)",
    addedAt: iso(-250),
  },
  {
    id: "kw-0002",
    term: "handloom",
    claimType: "handloom",
    action: "flagged",
    addedBy: "You (Admin)",
    addedAt: iso(-250),
  },
  {
    id: "kw-0003",
    term: "handmade",
    claimType: "handmade",
    action: "flagged",
    addedBy: "You (Admin)",
    addedAt: iso(-250),
  },
  {
    id: "kw-0004",
    term: "guaranteed cure",
    claimType: "medical_claim",
    action: "blocked",
    addedBy: "You (Admin)",
    addedAt: iso(-180),
  },
  {
    id: "kw-0005",
    term: "government certified",
    claimType: "other",
    action: "blocked",
    addedBy: "You (Admin)",
    addedAt: iso(-60),
  },
];

export const INITIAL_TAKEDOWNS: TakedownCase[] = [
  {
    id: "case-0001",
    kind: "duplicate_merge",
    listingTitle: "Hand-painted Clay Diya Set",
    sellerName: "Little Looms",
    reporter: "Catalog bot",
    reason: "Same product listed twice with different photos.",
    evidenceNote: "Titles, HSN code and seller match an existing live listing.",
    mergeIntoListingTitle: "Hand-painted Clay Diya Set (Set of 6)",
    status: "open",
    createdAt: iso(-2),
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
  },
  {
    id: "case-0002",
    kind: "ip_counterfeit",
    listingTitle: "Nike-style running shoes",
    sellerName: "Sunrise Leather Works",
    reporter: "Brand rights holder",
    reason: "Unauthorised use of a registered trademark and logo.",
    evidenceNote: "Takedown notice received with registration certificate attached.",
    mergeIntoListingTitle: null,
    status: "open",
    createdAt: iso(-1),
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
  },
  {
    id: "case-0003",
    kind: "duplicate_merge",
    listingTitle: "Wireless Earbuds",
    sellerName: "Modern Electronics",
    reporter: "Catalog bot",
    reason: "Two active listings for the same SKU under different titles.",
    evidenceNote: "Same seller, same HSN code, same MRP.",
    mergeIntoListingTitle: "Wireless Earbuds Pro",
    status: "action_taken",
    createdAt: iso(-15),
    decidedBy: "You (Admin)",
    decidedAt: iso(-13),
    decisionNote: "Merged into the newer listing; old listing delisted.",
  },
  {
    id: "case-0004",
    kind: "ip_counterfeit",
    listingTitle: "Fendi-style tote bag",
    sellerName: "Desert Rose Cosmetics",
    reporter: "Brand rights holder",
    reason: "Counterfeit use of a luxury brand name in the title.",
    evidenceNote: "No licence on file; seller has no brand authorisation record.",
    mergeIntoListingTitle: null,
    status: "action_taken",
    createdAt: iso(-40),
    decidedBy: "You (Admin)",
    decidedAt: iso(-38),
    decisionNote: "Listing taken down; seller warned.",
  },
  {
    id: "case-0005",
    kind: "duplicate_merge",
    listingTitle: "Wooden Jewellery Box",
    sellerName: "Heritage Wood Crafts",
    reporter: "Catalog bot",
    reason: "Possible duplicate flagged by title similarity.",
    evidenceNote: "Different dimensions and finish; not a true duplicate on review.",
    mergeIntoListingTitle: null,
    status: "dismissed",
    createdAt: iso(-55),
    decidedBy: "You (Admin)",
    decidedAt: iso(-53),
    decisionNote: "Not a duplicate; variants of the same product line.",
  },
  {
    id: "case-0006",
    kind: "ip_counterfeit",
    listingTitle: "Ray-Ban-style sunglasses",
    sellerName: "Modern Electronics",
    reporter: "Brand rights holder",
    reason: "Trademark complaint on the product title and brand field.",
    evidenceNote: "Awaiting the seller's response to the compliance notice.",
    mergeIntoListingTitle: null,
    status: "open",
    createdAt: iso(-4),
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
  },
  {
    id: "case-0007",
    kind: "duplicate_merge",
    listingTitle: "Embroidered Cushion Cover",
    sellerName: "Golden Thread Embroidery",
    reporter: "Catalog bot",
    reason: "Same images reused across two listings.",
    evidenceNote: "Confirmed duplicate; one listing has zero orders.",
    mergeIntoListingTitle: "Embroidered Cushion Cover (Pack of 2)",
    status: "action_taken",
    createdAt: iso(-70),
    decidedBy: "You (Admin)",
    decidedAt: iso(-68),
    decisionNote: "Merged; stock carried over to the surviving listing.",
  },
  {
    id: "case-0008",
    kind: "ip_counterfeit",
    listingTitle: "Generic branded water bottle",
    sellerName: "Anand Kirana Store",
    reporter: "Brand rights holder",
    reason: "Complaint on use of a bottled-water brand name.",
    evidenceNote: "Seller showed a valid distributor invoice; genuine stock.",
    mergeIntoListingTitle: null,
    status: "dismissed",
    createdAt: iso(-90),
    decidedBy: "You (Admin)",
    decidedAt: iso(-88),
    decisionNote: "Genuine distributor stock confirmed; no action.",
  },
];

export function deriveHsnRateStatus(rate: HsnRate, now: number = Date.now()): HsnRateStatus {
  const from = Date.parse(rate.validFrom);
  const to = rate.validTo === null ? null : Date.parse(rate.validTo);
  if (now < from) return "scheduled";
  if (to !== null && now >= to) return "expired";
  return "active";
}

export function attributesForCategory(categoryId: string): AttributeTemplate[] {
  return INITIAL_ATTRIBUTES.filter((a) => a.categoryId === categoryId);
}

export function childCategories(parentId: string | null): Category[] {
  return INITIAL_CATEGORIES.filter((c) => c.parentId === parentId);
}
