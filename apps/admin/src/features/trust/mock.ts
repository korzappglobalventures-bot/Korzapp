// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding and a scope note (no invented business values):
// - The permission key `fraud.review` is real (docs/DBSCHEMA.md section 25.3 permission list),
//   so this desk's purpose is real; the queues, case shape and statuses below are not backed by
//   any migration yet (no fraud/account-risk schema exists). This is a different concern from the
//   real `trust` schema (docs/DBSCHEMA.md line ~100: "guarantee rules, promise breaches,
//   compensations, caps"), which is a delivery-guarantee compensation engine, not account risk —
//   the `/trust` route name is this screen's own concept name, not a claim that it reads that
//   schema.
// - Risk level, case status and reason codes are desk-only states (same reasoning as
//   ../delivery-exceptions/mock.ts's `Resolution`): they have no StatusChip CHECK-constraint
//   backing, so packages/ui/src/lib/status-map.ts documents them as mock-only, same as
//   takedown_case and licence_checklist in earlier batches.

export type TrustCaseType = "cod_abuse" | "return_abuse" | "fake_review" | "linked_accounts";
export type TrustRiskLevel = "low" | "medium" | "high";
export type TrustCaseStatus = "open" | "flagged" | "cod_frozen" | "reviews_suspended" | "dismissed";
export type TrustHistoryKind = "flagged" | "cod_frozen" | "reviews_suspended" | "dismissed";

export interface TrustSignal {
  code: string;
  detail: string;
}

export interface TrustHistoryEntry {
  id: string;
  kind: TrustHistoryKind;
  note: string;
  by: string;
  at: string;
}

export interface TrustCase {
  id: string;
  caseNo: string;
  type: TrustCaseType;
  riskLevel: TrustRiskLevel;
  status: TrustCaseStatus;
  customerName: string | null;
  sellerName: string | null;
  maskedContact: string;
  maskedDevice: string;
  orderNo: string | null;
  reviewExcerpt: string | null;
  signals: TrustSignal[];
  openedAt: string;
  lastSignalAt: string;
  history: TrustHistoryEntry[];
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
// Anchored to the real clock at module load, not a fixed calendar date, so fixtures stay
// consistent however much later the tests actually run (same convention as
// ../grievances/mock.ts and ../delivery-exceptions/mock.ts).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

export const INITIAL_TRUST_CASES: TrustCase[] = [
  {
    id: "tc-0001",
    caseNo: "TC-2026-0301",
    type: "cod_abuse",
    riskLevel: "high",
    status: "open",
    customerName: "Ritesh Oberoi",
    sellerName: null,
    maskedContact: "•••• 1142",
    maskedDevice: "Device ending A47F",
    orderNo: "ORD-99410",
    reviewExcerpt: null,
    signals: [
      { code: "cod_refusal_rate_high", detail: "6 of the last 8 COD orders refused at the door" },
      {
        code: "multiple_delivery_addresses",
        detail: "4 different delivery addresses used in the last 10 days",
      },
    ],
    openedAt: iso(-18 * HOUR),
    lastSignalAt: iso(-2 * HOUR),
    history: [],
  },
  {
    id: "tc-0002",
    caseNo: "TC-2026-0298",
    type: "cod_abuse",
    riskLevel: "medium",
    status: "cod_frozen",
    customerName: "Bela Thakkar",
    sellerName: null,
    maskedContact: "•••• 5590",
    maskedDevice: "Device ending 0C12",
    orderNo: "ORD-99120",
    reviewExcerpt: null,
    signals: [
      { code: "cod_refusal_rate_high", detail: "4 of the last 6 COD orders refused at the door" },
    ],
    openedAt: iso(-6 * DAY),
    lastSignalAt: iso(-5 * DAY),
    history: [
      {
        id: "th-0001",
        kind: "cod_frozen",
        note: "Refusal pattern matches known COD-abuse signature; customer moved to prepaid-only.",
        by: "You (Admin)",
        at: iso(-5 * DAY),
      },
    ],
  },
  {
    id: "tc-0003",
    caseNo: "TC-2026-0276",
    type: "return_abuse",
    riskLevel: "high",
    status: "flagged",
    customerName: "Devendra Pillai",
    sellerName: null,
    maskedContact: "•••• 7731",
    maskedDevice: "Device ending 99B3",
    orderNo: "ORD-98760",
    reviewExcerpt: null,
    signals: [
      { code: "return_rate_high", detail: "72% of delivered orders returned in the last 90 days" },
      {
        code: "wardrobing_pattern",
        detail: "Returned apparel shows wear in QC photos consistent with short-term use",
      },
    ],
    openedAt: iso(-12 * DAY),
    lastSignalAt: iso(-3 * DAY),
    history: [
      {
        id: "th-0002",
        kind: "flagged",
        note: "Flagged for the returns desk to apply extra QC scrutiny on this customer's next return.",
        by: "You (Admin)",
        at: iso(-3 * DAY),
      },
    ],
  },
  {
    id: "tc-0004",
    caseNo: "TC-2026-0319",
    type: "return_abuse",
    riskLevel: "low",
    status: "open",
    customerName: "Ishita Rane",
    sellerName: null,
    maskedContact: "•••• 2246",
    maskedDevice: "Device ending 71E0",
    orderNo: "ORD-99502",
    reviewExcerpt: null,
    signals: [
      {
        code: "return_rate_elevated",
        detail: "38% of delivered orders returned in the last 90 days",
      },
    ],
    openedAt: iso(-4 * HOUR),
    lastSignalAt: iso(-4 * HOUR),
    history: [],
  },
  {
    id: "tc-0005",
    caseNo: "TC-2026-0288",
    type: "fake_review",
    riskLevel: "high",
    status: "reviews_suspended",
    customerName: "Om Trivedi",
    sellerName: null,
    maskedContact: "•••• 4408",
    maskedDevice: "Device ending 5A61",
    orderNo: null,
    reviewExcerpt:
      '"Best product ever best price fast delivery 5 star" (posted on 6 different products within 42 minutes)',
    signals: [
      { code: "review_velocity_spike", detail: "6 reviews posted within 42 minutes" },
      { code: "templated_text", detail: "Near-identical wording repeated across all 6 reviews" },
    ],
    openedAt: iso(-9 * DAY),
    lastSignalAt: iso(-8 * DAY),
    history: [
      {
        id: "th-0003",
        kind: "reviews_suspended",
        note: "Review posting suspended pending a manual look at all 6 reviews.",
        by: "You (Admin)",
        at: iso(-8 * DAY),
      },
    ],
  },
  {
    id: "tc-0006",
    caseNo: "TC-2026-0241",
    type: "fake_review",
    riskLevel: "medium",
    status: "dismissed",
    customerName: "Lakshmi Narayanan",
    sellerName: null,
    maskedContact: "•••• 6672",
    maskedDevice: "Device ending 2D9F",
    orderNo: null,
    reviewExcerpt: '"Good quality, arrived on time, would buy again."',
    signals: [{ code: "review_velocity_spike", detail: "3 reviews posted within 2 hours" }],
    openedAt: iso(-20 * DAY),
    lastSignalAt: iso(-19 * DAY),
    history: [
      {
        id: "th-0004",
        kind: "dismissed",
        note: "Reviewer is a verified repeat buyer across the 3 products; wording matches past genuine reviews.",
        by: "You (Admin)",
        at: iso(-19 * DAY),
      },
    ],
  },
  {
    id: "tc-0007",
    caseNo: "TC-2026-0305",
    type: "linked_accounts",
    riskLevel: "high",
    status: "flagged",
    customerName: null,
    sellerName: "Desert Rose Cosmetics",
    maskedContact: "•••• 9013",
    maskedDevice: "Device ending 11FA",
    orderNo: null,
    reviewExcerpt: null,
    signals: [
      {
        code: "shared_bank_account",
        detail: 'Same bank account number as seller "Rose Garden Essentials" (suspended 2026-11)',
      },
      {
        code: "shared_device_fingerprint",
        detail: "Seller app opened from the same device as 2 other seller accounts",
      },
    ],
    openedAt: iso(-30 * HOUR),
    lastSignalAt: iso(-10 * HOUR),
    history: [
      {
        id: "th-0005",
        kind: "flagged",
        note: "Flagged for KYC re-verification given the shared bank account with a suspended seller.",
        by: "You (Admin)",
        at: iso(-10 * HOUR),
      },
    ],
  },
  {
    id: "tc-0008",
    caseNo: "TC-2026-0312",
    type: "linked_accounts",
    riskLevel: "medium",
    status: "open",
    customerName: null,
    sellerName: "Golden Thread Embroidery",
    maskedContact: "•••• 3357",
    maskedDevice: "Device ending C602",
    orderNo: null,
    reviewExcerpt: null,
    signals: [
      {
        code: "shared_device_fingerprint",
        detail: "Seller app opened from the same device as 1 other seller account",
      },
    ],
    openedAt: iso(-5 * HOUR),
    lastSignalAt: iso(-5 * HOUR),
    history: [],
  },
];

export type TrustTab = "all" | TrustCaseType;

export function matchesTrustTab(c: TrustCase, tab: TrustTab): boolean {
  return tab === "all" || c.type === tab;
}

export function listTrustCases(
  tab: TrustTab,
  offset: number,
  limit: number,
): { items: TrustCase[]; total: number } {
  const filtered = INITIAL_TRUST_CASES.filter((c) => matchesTrustTab(c, tab));
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getMockTrustCase(id: string): TrustCase | null {
  const found = INITIAL_TRUST_CASES.find((c) => c.id === id);
  return found ? structuredClone(found) : null;
}
