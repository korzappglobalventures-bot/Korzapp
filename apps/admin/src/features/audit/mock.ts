// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding (no invented business values):
// - Row shape mirrors audit.audit_log exactly (docs/DBSCHEMA.md section 21.4, migration-backed,
//   append-only -- revoke update/delete/truncate): id, at, actor_id, actor_role, action,
//   target_type, target_id, reason, request_id, before, after, prev_hash, row_hash.
// - MASKED_KEYS below is audit.masked_key's real seed list (docs/DBSCHEMA.md section 21.5): any
//   field in `before`/`after` whose key is in this list is shown as "***" in both states, same as
//   the real audit.mask_pii() function -- never a raw phone/PAN/bank/address value, per this
//   batch's own instruction.
// - actorRole values are the real 9 role codes (supabase/migrations/0005_seed_rbac.sql) plus
//   "system" / "worker" / "cron" for automated actors, which are not a role row but a real
//   distinction the audit trail needs to make (an action with no human actor_id).
// - action / target_type strings reflect actions from already-built desks in this repo (seller
//   suspension, KYC review, listing moderation, settlement approval, grievance acknowledgement,
//   this batch's own admin invite and flag toggle) so the log reads like a real trail, not
//   placeholder text.

export const MASKED_KEYS = [
  "phone",
  "email",
  "pan",
  "aadhaar",
  "gstin",
  "account_no",
  "ifsc",
  "address_line",
  "otp",
  "upi_vpa",
] as const;

export type AuditActorRole =
  | "super_admin"
  | "ops_admin"
  | "catalog_moderator"
  | "finance_maker"
  | "finance_checker"
  | "support_agent"
  | "grievance_officer"
  | "compliance_officer"
  | "field_agent"
  | "system"
  | "worker"
  | "cron";

export type JsonRecord = Record<string, string | number | boolean | null>;

export interface AuditLogRow {
  id: string;
  at: string;
  actorId: string | null;
  actorRole: AuditActorRole;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  requestId: string;
  before: JsonRecord | null;
  after: JsonRecord | null;
  rowHash: string;
}

/** audit.mask_pii()'s own behaviour: replace any masked-key field's value with "***", in both
 * `before` and `after`, before the row ever reaches an admin screen. */
function mask(record: JsonRecord | null): JsonRecord | null {
  if (!record) return record;
  const masked: JsonRecord = {};
  for (const [key, value] of Object.entries(record)) {
    masked[key] = (MASKED_KEYS as readonly string[]).includes(key) ? "***" : value;
  }
  return masked;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
// Anchored to the real clock at module load, not a fixed calendar date (same convention as the
// other Batch 9/10/11 mock files).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

interface RawRow {
  id: string;
  at: string;
  actorId: string | null;
  actorRole: AuditActorRole;
  action: string;
  targetType: string;
  targetId: string;
  reason: string | null;
  requestId: string;
  before: JsonRecord | null;
  after: JsonRecord | null;
  rowHash: string;
}

const RAW_ROWS: RawRow[] = [
  {
    id: "aud-0001",
    at: iso(-20 * 60_000),
    actorId: "stf-0002",
    actorRole: "ops_admin",
    action: "seller.suspend",
    targetType: "seller",
    targetId: "SLR-0042",
    reason: "Repeated delivery-SLA breaches flagged by the exceptions desk.",
    requestId: "req-7f3a1c",
    before: { status: "on_hold" },
    after: { status: "suspended" },
    rowHash: "a1b2c3d4e5f6",
  },
  {
    id: "aud-0002",
    at: iso(-3 * HOUR),
    actorId: "stf-0002",
    actorRole: "ops_admin",
    action: "kyc.approve",
    targetType: "seller_application",
    targetId: "APP-1183",
    reason: "PAN and bank verification matched; documents clear.",
    requestId: "req-2b9e40",
    before: { status: "kyc_pending", pan: "AAAAA0000A", account_no: "000111222333" },
    after: { status: "approved", pan: "AAAAA0000A", account_no: "000111222333" },
    rowHash: "b2c3d4e5f6a1",
  },
  {
    id: "aud-0003",
    at: iso(-5 * HOUR),
    actorId: "stf-0003",
    actorRole: "catalog_moderator",
    action: "listing.moderate",
    targetType: "product",
    targetId: "PRD-5521",
    reason: "Misleading MRP claim on the listing image; sent back for correction.",
    requestId: "req-9c1d77",
    before: { status: "in_review" },
    after: { status: "rejected" },
    rowHash: "c3d4e5f6a1b2",
  },
  {
    id: "aud-0004",
    at: iso(-1 * DAY),
    actorId: "stf-0005",
    actorRole: "finance_checker",
    action: "settlement.approve",
    targetType: "settlement_run",
    targetId: "SR-2026-0091",
    reason: "Preview matched the prepared batch; no variance.",
    requestId: "req-4e5f61",
    before: { status: "previewed" },
    after: { status: "approved" },
    rowHash: "d4e5f6a1b2c3",
  },
  {
    id: "aud-0005",
    at: iso(-26 * HOUR),
    actorId: "stf-0007",
    actorRole: "grievance_officer",
    action: "grievance.acknowledge",
    targetType: "grievance",
    targetId: "GR-2026-0301",
    reason: null,
    requestId: "req-5f61a2",
    before: { status: "received", phone: "+919876500142" },
    after: { status: "acknowledged", phone: "+919876500142" },
    rowHash: "e5f6a1b2c3d4",
  },
  {
    id: "aud-0006",
    at: iso(-2 * DAY),
    actorId: null,
    actorRole: "worker",
    action: "export.completed",
    targetType: "data_export",
    targetId: "EXP-0077",
    reason: null,
    requestId: "req-61a2b3",
    before: { status: "running" },
    after: { status: "completed", email: "redacted@example.com" },
    rowHash: "f6a1b2c3d4e5",
  },
  {
    id: "aud-0007",
    at: iso(-30 * HOUR),
    actorId: null,
    actorRole: "cron",
    action: "erasure.swept",
    targetType: "erasure_request",
    targetId: "ERQ-0014",
    reason: "Cooling-off period elapsed with no blockers outstanding.",
    requestId: "req-72b3c4",
    before: { status: "pending", address_line: "12 MG Road" },
    after: { status: "completed", address_line: "12 MG Road" },
    rowHash: "a1b2c3d4e5f7",
  },
  {
    id: "aud-0008",
    at: iso(-4 * DAY),
    actorId: "stf-0001",
    actorRole: "super_admin",
    action: "admin_user.invite",
    targetType: "staff_membership",
    targetId: "stf-0009",
    reason: "New field agent for the Jaipur onboarding drive.",
    requestId: "req-83c4d5",
    before: null,
    after: { role_code: "field_agent", status: "invited", phone: "+919876611193" },
    rowHash: "b2c3d4e5f6a2",
  },
  {
    id: "aud-0009",
    at: iso(-6 * DAY),
    actorId: "stf-0001",
    actorRole: "super_admin",
    action: "flag.toggle",
    targetType: "feature_flag",
    targetId: "hyperlocal.shadowfax.disabled",
    reason: "Shadowfax webhook outage; pausing new hyperlocal bookings through them.",
    requestId: "req-94d5e6",
    before: { enabled: false, version: 1 },
    after: { enabled: true, version: 2 },
    rowHash: "c3d4e5f6a1c3",
  },
  {
    id: "aud-0010",
    at: iso(-7 * DAY),
    actorId: "stf-0008",
    actorRole: "compliance_officer",
    action: "audit.logged",
    targetType: "dark_pattern_audit",
    targetId: "DPA-2026",
    reason: "Annual self-audit filed with two items marked action needed.",
    requestId: "req-a5e6f7",
    before: null,
    after: { result: "pass_with_actions" },
    rowHash: "d4e5f6a1b2d4",
  },
];

export const INITIAL_AUDIT_LOG: AuditLogRow[] = RAW_ROWS.map((r) => ({
  ...r,
  before: mask(r.before),
  after: mask(r.after),
}));

export type AuditActionFilter = string;
export type AuditTargetTypeFilter = string;

export const AUDIT_ACTOR_ROLES: AuditActorRole[] = [
  "super_admin",
  "ops_admin",
  "catalog_moderator",
  "finance_maker",
  "finance_checker",
  "support_agent",
  "grievance_officer",
  "compliance_officer",
  "field_agent",
  "system",
  "worker",
  "cron",
];

export function listAuditActions(): string[] {
  return Array.from(new Set(INITIAL_AUDIT_LOG.map((r) => r.action))).sort();
}

export function listAuditTargetTypes(): string[] {
  return Array.from(new Set(INITIAL_AUDIT_LOG.map((r) => r.targetType))).sort();
}

export function listAuditLog(
  filters: {
    actorRole?: AuditActorRole | undefined;
    action?: string | undefined;
    targetType?: string | undefined;
  },
  offset: number,
  limit: number,
): { items: AuditLogRow[]; total: number } {
  const filtered = INITIAL_AUDIT_LOG.filter(
    (r) =>
      (!filters.actorRole || r.actorRole === filters.actorRole) &&
      (!filters.action || r.action === filters.action) &&
      (!filters.targetType || r.targetType === filters.targetType),
  );
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getMockAuditEntry(id: string): AuditLogRow | null {
  const found = INITIAL_AUDIT_LOG.find((r) => r.id === id);
  return found ? structuredClone(found) : null;
}
