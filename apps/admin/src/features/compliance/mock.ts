// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding (no invented business values):
// - Policy versions, the dark-pattern audit shape and its result values mirror
//   compliance.policy_version and compliance.dark_pattern_audit (docs/DBSCHEMA.md section 20)
//   verbatim where a column exists; `result` is the real CHECK-constraint ('pass',
//   'pass_with_actions', 'fail').
// - The 13 dark patterns listed below are the Central Consumer Protection Authority's
//   "Guidelines for Prevention and Regulation of Dark Patterns, 2023" (the public law the PRD
//   cites at docs/03-PRD.md line 579, "13 patterns banned (drip pricing, false urgency, basket
//   sneaking and others)"); this is a fixed external legal fact, not a business value to ask the
//   client about.
// - `compliance.erasure_request` has no full DDL in docs/DBSCHEMA.md; its shape here (status,
//   cooling-off, blocked reason) is read directly from the prose in C-63 (docs/DBSCHEMA.md
//   section 29.1), not invented: `erasure_blocked` reasons are exactly `open_order`,
//   `pending_refund`, `open_dispute`, `staff_or_seller_account`.
// - The prior-price and ranking-version audit log has no dedicated table; its two kinds reuse the
//   real `pricing.price` history and `compliance.ranking_version` shapes (section 20) as a single
//   read-only log for this screen.

export type DarkPatternCode =
  | "false_urgency"
  | "basket_sneaking"
  | "confirm_shaming"
  | "forced_action"
  | "subscription_trap"
  | "interface_interference"
  | "bait_and_switch"
  | "drip_pricing"
  | "disguised_ad"
  | "nagging"
  | "trick_wording"
  | "saas_billing"
  | "rank_manipulation";

export const DARK_PATTERNS: readonly DarkPatternCode[] = [
  "false_urgency",
  "basket_sneaking",
  "confirm_shaming",
  "forced_action",
  "subscription_trap",
  "interface_interference",
  "bait_and_switch",
  "drip_pricing",
  "disguised_ad",
  "nagging",
  "trick_wording",
  "saas_billing",
  "rank_manipulation",
];

export type PatternOutcome = "pass" | "action_needed";

export interface DarkPatternFinding {
  pattern: DarkPatternCode;
  outcome: PatternOutcome;
  note: string;
}

export type AuditResult = "pass" | "pass_with_actions" | "fail";

export interface DarkPatternAudit {
  id: string;
  auditYear: number;
  auditorName: string;
  auditorType: "internal" | "external";
  conductedOn: string;
  scope: string;
  result: AuditResult;
  findings: DarkPatternFinding[];
  reportRef: string;
  certificateRef: string | null;
  displayedFrom: string | null;
  displayedUntil: string | null;
  signedOffBy: string;
}

export type PolicyKey = "terms" | "privacy" | "returns" | "seller_agreement";

export interface PolicyVersionRow {
  id: string;
  policyKey: PolicyKey;
  version: number;
  effectiveFrom: string;
  materialChange: boolean;
  localesAvailable: ("en" | "hi")[];
  publishedBy: string;
}

export type ErasureStatus = "pending" | "blocked" | "completed";
export type ErasureBlockedReason =
  "open_order" | "pending_refund" | "open_dispute" | "staff_or_seller_account";

export interface ErasureRequest {
  id: string;
  userMasked: string;
  requestedAt: string;
  status: ErasureStatus;
  coolingOffUntil: string | null;
  blockedReason: ErasureBlockedReason | null;
  completedAt: string | null;
}

export type AuditLogKind = "prior_price_check" | "ranking_version_change";

export interface PriorPriceDetail {
  productName: string;
  mrpPaise: number;
  sellingPricePaise: number;
  lowestPrice30dPaise: number;
}

export interface RankingChangeDetail {
  version: number;
  parametersSummary: string;
  paidLabelsCount: number;
  approvedBy: string;
}

export interface AuditLogEntry {
  id: string;
  kind: AuditLogKind;
  at: string;
  summary: string;
  priorPrice: PriorPriceDetail | null;
  rankingChange: RankingChangeDetail | null;
}

const DAY = 86_400_000;
// Anchored to the real clock at module load, not a fixed calendar date (same convention as
// ../grievances/mock.ts and ../trust/mock.ts).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();
const dateOnly = (offsetMs: number) => iso(offsetMs).slice(0, 10);

const PASS: DarkPatternFinding[] = DARK_PATTERNS.filter(
  (p) => p !== "nagging" && p !== "drip_pricing",
).map((pattern) => ({ pattern, outcome: "pass", note: "No instance found in the audited scope." }));

export const INITIAL_AUDIT: DarkPatternAudit = {
  id: "audit-2026",
  auditYear: 2026,
  auditorName: "Meridian Compliance Advisors",
  auditorType: "external",
  conductedOn: dateOnly(-24 * DAY),
  scope:
    "Checkout flow, cart, listings and notification copy across storefront web and the customer app",
  result: "pass_with_actions",
  findings: [
    ...PASS,
    {
      pattern: "nagging",
      outcome: "action_needed",
      note: "Repeat marketing-consent prompts within the same checkout session — fix before the next audit.",
    },
    {
      pattern: "drip_pricing",
      outcome: "action_needed",
      note: "A seller-set handling charge appeared only at the payment step on 2 of 40 listings sampled — seller notified to move it to the product page.",
    },
  ],
  reportRef: "private/compliance/audits/2026/report.pdf",
  certificateRef: "public/compliance/certificates/2026.pdf",
  displayedFrom: dateOnly(-10 * DAY),
  displayedUntil: dateOnly(355 * DAY),
  signedOffBy: "You (Admin)",
};

export const INITIAL_POLICY_VERSIONS: PolicyVersionRow[] = [
  {
    id: "pv-terms",
    policyKey: "terms",
    version: 3,
    effectiveFrom: dateOnly(-40 * DAY),
    materialChange: false,
    localesAvailable: ["en", "hi"],
    publishedBy: "You (Admin)",
  },
  {
    id: "pv-privacy",
    policyKey: "privacy",
    version: 4,
    effectiveFrom: dateOnly(-14 * DAY),
    materialChange: true,
    localesAvailable: ["en", "hi"],
    publishedBy: "You (Admin)",
  },
  {
    id: "pv-returns",
    policyKey: "returns",
    version: 2,
    effectiveFrom: dateOnly(-70 * DAY),
    materialChange: false,
    localesAvailable: ["en", "hi"],
    publishedBy: "You (Admin)",
  },
  {
    id: "pv-seller-agreement",
    policyKey: "seller_agreement",
    version: 5,
    effectiveFrom: dateOnly(-95 * DAY),
    materialChange: false,
    localesAvailable: ["en"],
    publishedBy: "You (Admin)",
  },
];

export const INITIAL_ERASURE_REQUESTS: ErasureRequest[] = [
  {
    id: "er-0001",
    userMasked: "G•••• S••••• (phone ending 4821)",
    requestedAt: iso(-2 * DAY),
    status: "pending",
    coolingOffUntil: iso(5 * DAY),
    blockedReason: null,
    completedAt: null,
  },
  {
    id: "er-0002",
    userMasked: "F•••• A•• (phone ending 7790)",
    requestedAt: iso(-6 * DAY),
    status: "blocked",
    coolingOffUntil: iso(1 * DAY),
    blockedReason: "open_order",
    completedAt: null,
  },
  {
    id: "er-0003",
    userMasked: "P•••• D••••••• (phone ending 3302)",
    requestedAt: iso(-9 * DAY),
    status: "blocked",
    coolingOffUntil: null,
    blockedReason: "pending_refund",
    completedAt: null,
  },
  {
    id: "er-0004",
    userMasked: "A•••• G••• (phone ending 6617)",
    requestedAt: iso(-20 * DAY),
    status: "completed",
    coolingOffUntil: null,
    blockedReason: null,
    completedAt: iso(-12 * DAY),
  },
];

export const INITIAL_AUDIT_LOG: AuditLogEntry[] = [
  {
    id: "al-0001",
    kind: "prior_price_check",
    at: iso(-2 * 3_600_000),
    summary: "Wireless Earbuds Pro — prior-price line recalculated",
    priorPrice: {
      productName: "Wireless Earbuds Pro",
      mrpPaise: 299_900,
      sellingPricePaise: 199_900,
      lowestPrice30dPaise: 179_900,
    },
    rankingChange: null,
  },
  {
    id: "al-0002",
    kind: "ranking_version_change",
    at: iso(-3 * DAY),
    summary: "Ranking version 7 published",
    priorPrice: null,
    rankingChange: {
      version: 7,
      parametersSummary: "Relevance 55% / Price-value 20% / Rating 15% / Freshness 10%",
      paidLabelsCount: 2,
      approvedBy: "You (Admin)",
    },
  },
  {
    id: "al-0003",
    kind: "prior_price_check",
    at: iso(-5 * 3_600_000),
    summary: "Handloom Cotton Saree — prior-price line recalculated",
    priorPrice: {
      productName: "Handloom Cotton Saree",
      mrpPaise: 450_000,
      sellingPricePaise: 360_000,
      lowestPrice30dPaise: 360_000,
    },
    rankingChange: null,
  },
  {
    id: "al-0004",
    kind: "ranking_version_change",
    at: iso(-33 * DAY),
    summary: "Ranking version 6 published",
    priorPrice: null,
    rankingChange: {
      version: 6,
      parametersSummary: "Relevance 60% / Price-value 20% / Rating 15% / Freshness 5%",
      paidLabelsCount: 0,
      approvedBy: "You (Admin)",
    },
  },
  {
    id: "al-0005",
    kind: "prior_price_check",
    at: iso(-26 * 3_600_000),
    summary: "Brass Table Lamp — prior-price line recalculated",
    priorPrice: {
      productName: "Brass Table Lamp",
      mrpPaise: 220_000,
      sellingPricePaise: 220_000,
      lowestPrice30dPaise: 199_900,
    },
    rankingChange: null,
  },
];

export function getLatestAudit(): DarkPatternAudit {
  return structuredClone(INITIAL_AUDIT);
}

export function listPolicyVersions(): PolicyVersionRow[] {
  return structuredClone(INITIAL_POLICY_VERSIONS);
}

export function listErasureRequests(): ErasureRequest[] {
  return structuredClone(INITIAL_ERASURE_REQUESTS);
}

export function listAuditLog(
  offset: number,
  limit: number,
): { items: AuditLogEntry[]; total: number } {
  return {
    items: structuredClone(INITIAL_AUDIT_LOG.slice(offset, offset + limit)),
    total: INITIAL_AUDIT_LOG.length,
  };
}
