// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding (no invented business values):
// - The 9 role codes, their scope and their permission-key grants below are copied verbatim from
//   supabase/migrations/0005_seed_rbac.sql (that migration's own header marks the grants as a
//   DRAFT to be confirmed with the client before any real admin account is granted one of these
//   roles in a non-local environment -- copied as-is here, not re-decided).
// - identity.staff_membership.status CHECK values are real: 'invited' | 'active' | 'suspended' |
//   'removed' (docs/DBSCHEMA.md identity section).
// - identity.staff_membership has no mfa_enrolled column -- migration 0040 dropped it because AAL2
//   is now enforced server-side (CLAUDE.md). The `aal2Enrolled` field below is a desk-only mock
//   stand-in for Supabase's own auth.mfa_factors state, not a claim that staff_membership still
//   carries that column.
// - There is no CIDR allow-list table in docs/DBSCHEMA.md yet; IpAllowlistRule below is mock-only,
//   same reasoning as takedown_case/licence_checklist in earlier batches.

export type RoleCode =
  | "super_admin"
  | "ops_admin"
  | "catalog_moderator"
  | "finance_maker"
  | "finance_checker"
  | "support_agent"
  | "grievance_officer"
  | "compliance_officer"
  | "field_agent";

export interface RoleDefinition {
  code: RoleCode;
  description: string;
  /** "*" means every permission key (super_admin only, per 0005_seed_rbac.sql). */
  permissions: string[] | "*";
}

// Verbatim from supabase/migrations/0005_seed_rbac.sql.
export const ROLE_DEFINITIONS: RoleDefinition[] = [
  { code: "super_admin", description: "Every platform permission key.", permissions: "*" },
  {
    code: "ops_admin",
    description: "Day-to-day marketplace operations.",
    permissions: [
      "sellers.kyc.review",
      "sellers.suspend",
      "orders.view",
      "orders.override_status",
      "delivery.exceptions",
      "delivery.mode_override",
      "fraud.review",
    ],
  },
  {
    code: "catalog_moderator",
    description: "Listing moderation and CMS content.",
    permissions: ["listings.moderate", "cms.edit"],
  },
  {
    code: "finance_maker",
    description: "Prepares money-moving requests for a checker to approve.",
    permissions: [
      "fees.edit",
      "settlement.prepare",
      "deposits.manage",
      "cod.limit.edit",
      "wallet.adjust",
    ],
  },
  {
    code: "finance_checker",
    description: "Approves what a finance maker prepares (maker-checker separation).",
    permissions: ["settlement.approve", "refunds.approve.l2", "deposits.refund.approve"],
  },
  {
    code: "support_agent",
    description: "Customer-facing order support.",
    permissions: ["orders.view", "refunds.approve.l1"],
  },
  {
    code: "grievance_officer",
    description: "Consumer Protection Act grievance handling.",
    permissions: ["grievance.manage"],
  },
  {
    code: "compliance_officer",
    description: "Audit trail and compliance oversight.",
    permissions: ["audit.view"],
  },
  {
    code: "field_agent",
    description: "Assisted seller onboarding in the field.",
    permissions: ["sellers.onboard_assisted", "sellers.verify_maker"],
  },
];

export const LAUNCH_PERMISSION_KEYS = [
  "orders.view",
  "orders.override_status",
  "sellers.kyc.review",
  "sellers.suspend",
  "sellers.onboard_assisted",
  "sellers.verify_maker",
  "listings.moderate",
  "cms.edit",
  "fees.edit",
  "settlement.prepare",
  "settlement.approve",
  "deposits.manage",
  "deposits.refund.approve",
  "cod.limit.edit",
  "wallet.adjust",
  "refunds.approve.l1",
  "refunds.approve.l2",
  "delivery.exceptions",
  "delivery.mode_override",
  "fraud.review",
  "grievance.manage",
  "audit.view",
] as const;

export function roleHasPermission(role: RoleDefinition, key: string): boolean {
  return role.permissions === "*" || role.permissions.includes(key);
}

export type StaffStatus = "invited" | "active" | "suspended" | "removed";

export interface StaffMember {
  id: string;
  name: string;
  maskedPhone: string;
  roleCode: RoleCode;
  status: StaffStatus;
  aal2Enrolled: boolean;
  lastSeenAt: string | null;
}

export interface IpAllowlistRule {
  id: string;
  cidr: string;
  label: string;
  addedBy: string;
  addedAt: string;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;
// Anchored to the real clock at module load, not a fixed calendar date (same convention as the
// other Batch 9/10/11 mock files).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

export const INITIAL_STAFF: StaffMember[] = [
  {
    id: "stf-0001",
    name: "Priyanka Deshmukh",
    maskedPhone: "+91 ******0142",
    roleCode: "super_admin",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-20 * 60_000),
  },
  {
    id: "stf-0002",
    name: "Arvind Subramaniam",
    maskedPhone: "+91 ******7719",
    roleCode: "ops_admin",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-3 * HOUR),
  },
  {
    id: "stf-0003",
    name: "Neha Kulkarni",
    roleCode: "catalog_moderator",
    maskedPhone: "+91 ******3384",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-1 * DAY),
  },
  {
    id: "stf-0004",
    name: "Rohit Bansal",
    maskedPhone: "+91 ******5561",
    roleCode: "finance_maker",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-5 * HOUR),
  },
  {
    id: "stf-0005",
    name: "Sunita Reddy",
    maskedPhone: "+91 ******9028",
    roleCode: "finance_checker",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-6 * HOUR),
  },
  {
    id: "stf-0006",
    name: "Karan Malhotra",
    maskedPhone: "+91 ******2246",
    roleCode: "support_agent",
    status: "suspended",
    aal2Enrolled: false,
    lastSeenAt: iso(-11 * DAY),
  },
  {
    id: "stf-0007",
    name: "Farida Sheikh",
    maskedPhone: "+91 ******6630",
    roleCode: "grievance_officer",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-2 * DAY),
  },
  {
    id: "stf-0008",
    name: "Vivek Choudhary",
    maskedPhone: "+91 ******8847",
    roleCode: "compliance_officer",
    status: "active",
    aal2Enrolled: true,
    lastSeenAt: iso(-4 * DAY),
  },
  {
    id: "stf-0009",
    name: "Meenal Joshi",
    maskedPhone: "+91 ******1193",
    roleCode: "field_agent",
    status: "invited",
    aal2Enrolled: false,
    lastSeenAt: null,
  },
  {
    id: "stf-0010",
    name: "Tarun Nair",
    maskedPhone: "+91 ******4475",
    roleCode: "support_agent",
    status: "removed",
    aal2Enrolled: false,
    lastSeenAt: iso(-60 * DAY),
  },
];

export const INITIAL_IP_RULES: IpAllowlistRule[] = [
  {
    id: "ip-0001",
    cidr: "103.21.244.0/24",
    label: "Mumbai ops office",
    addedBy: "Priyanka Deshmukh",
    addedAt: iso(-90 * DAY),
  },
  {
    id: "ip-0002",
    cidr: "49.36.0.0/16",
    label: "Finance team VPN",
    addedBy: "Priyanka Deshmukh",
    addedAt: iso(-45 * DAY),
  },
  {
    id: "ip-0003",
    cidr: "157.51.0.0/16",
    label: "Compliance officer home office (temporary)",
    addedBy: "Vivek Choudhary",
    addedAt: iso(-6 * DAY),
  },
];

export function listStaff(): StaffMember[] {
  return structuredClone(INITIAL_STAFF);
}

export function listIpRules(): IpAllowlistRule[] {
  return structuredClone(INITIAL_IP_RULES);
}
