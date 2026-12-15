/**
 * The 13 dark patterns of the CCPA Guidelines for Prevention and Regulation of Dark Patterns, 2023 (Annexure 1).
 * A fixed external legal list, not a business value. [VERIFY - counsel] against the gazette text (DBSCHEMA C-120).
 * The codes must match the list inside api.compliance_record_audit (migration 0116).
 */
export const DARK_PATTERNS = [
  "false_urgency",
  "basket_sneaking",
  "confirm_shaming",
  "forced_action",
  "subscription_trap",
  "interface_interference",
  "bait_and_switch",
  "drip_pricing",
  "disguised_advertisement",
  "nagging",
  "trick_question",
  "saas_billing",
  "rogue_malware",
] as const;
export type DarkPattern = (typeof DARK_PATTERNS)[number];

export const AUDIT_RESULTS = ["pass", "pass_with_actions", "fail"] as const;
export const AUDITOR_TYPES = ["internal", "external"] as const;
export const ERASURE_STATUSES = ["pending", "processing", "completed", "cancelled"] as const;
export const EXPORT_STATUSES = ["requested", "building", "ready", "failed", "expired"] as const;
export const PAGE_SIZE = 25;

/** Technical limits that match the bucket and the function (0116). */
export const REPORT_MAX_BYTES = 20 * 1024 * 1024;
