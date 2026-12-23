// Audit pass 2: see tools/ui-audit/pass2/shared.ts.
// Empty, error and no-access states of seven admin desks the baseline saw only in their default state:
// compliance, content, fees, flags, reports, returns (list) and the return detail. Every desk maps the server's
// machine code "forbidden" (in the PostgREST `message`) to its no-access copy, so `forbidden` (403, "forbidden")
// is the real refusal. Skipped, because the desk has no distinct empty state at first paint:
//  - content: the pages tab always lists the six pages ("not published" is already the default state); the FAQ
//    empty state sits on the second tab, which loads only when opened.
//  - flags: the switch list is fixed (an empty list draws only the headings); the per-shop "none switched off"
//    lines are already in the default state.
import { failWith } from "../../../tests/e2e/helpers/mock-backend";
import { adminBase, feesReads, flagsReads } from "../../../tests/e2e/helpers/fixtures-admin-core";
import type { AuditEntry } from "../manifest";
import { admin, boom, forbidden } from "./shared";

const base = adminBase;

// ---------- compliance (api.compliance_overview, api.compliance_erasure_list; features/compliance/schema.ts) ----------
const complianceEmpty = {
  compliance_overview: {
    cooling_off: { days: 7, source: "dev_default" },
    erasure: {},
    erasure_pending_blocked: 0,
    exports: {},
    sla_breaches: [],
    audit: { count: 0, latest_year: null },
  },
  compliance_erasure_list: { items: [], next: null, total: 0, total_capped: false },
};

// ---------- content (api.page_list, api.faq_list; features/content/schema.ts) ----------
// faq_list loads only on the FAQs tab; answered anyway so a tab change never reads as an unmocked call.
const contentFaqs = { faq_list: [] };

// ---------- reports (api.admin_report_orders; features/reports/schema.ts): a window with no order at all ----------
const ordersEmpty = {
  window: "last_30d",
  from: "2026-11-16",
  to: "2026-12-15",
  bucket: "day",
  fy: null,
  as_of: "2026-12-15T10:00:00Z",
  orders_placed: 0,
  orders_cod: 0,
  orders_prepaid: 0,
  item_value_paise: 0,
  series: [],
  delivered_by_mode: [],
  failed_by_mode: [],
  codes_locked_now: 0,
  shipments_confirmed: 0,
  shipments_cancelled: 0,
  cancellation_rate_pct: null,
  cancelled_by: { customer: 0, seller: 0, system: 0, admin: 0 },
};

// ---------- returns (api.admin_returns_queue 0121/0135, api.admin_return_detail; features/returns/schema.ts) ----------
const RETURN_ID = "c0121000-0000-7000-8000-000000000001";
// no refund timer configured: overdue_count null hides the overdue filter, as on a fresh install
const returnsEmpty = { items: [], counts: {}, overdue_count: null, next: null };

export const ENTRIES: AuditEntry[] = [
  // (the sheet-only return detail states, RETURN_DETAIL below, are appended at the end of the file)
  // compliance
  admin(
    "compliance.empty",
    "/compliance",
    "Compliance desk with no erasure, export or breach: zero tiles and the empty erasure list",
    { ...base, ...complianceEmpty },
  ),
  admin(
    "compliance.error",
    "/compliance",
    "Compliance desk when the overview and erasure reads fail (error with Retry)",
    { ...base, compliance_overview: boom, compliance_erasure_list: boom },
  ),
  admin(
    "compliance.forbidden",
    "/compliance",
    "Compliance desk for staff without compliance.view (no-access copy, no Retry)",
    { ...base, compliance_overview: forbidden, compliance_erasure_list: forbidden },
  ),

  // content
  admin("content.error", "/content", "Content desk when the page list fails (error with Retry)", {
    ...base,
    page_list: boom,
    ...contentFaqs,
  }),
  admin(
    "content.forbidden",
    "/content",
    "Content desk for staff without cms.edit (no-access copy, no Retry)",
    { ...base, page_list: forbidden, ...contentFaqs },
  ),

  // fees
  admin("fees.empty", "/fees", "Fees desk with no rate in the current view (empty rates list)", {
    ...base,
    ...feesReads,
    fees_list_rates: { items: [], next: null },
  }),
  admin("fees.error", "/fees", "Fees desk when the rates read fails", {
    ...base,
    ...feesReads,
    fees_list_rates: boom,
  }),
  admin("fees.forbidden", "/fees", "Fees desk for staff without the fees keys (no-access line)", {
    ...base,
    ...feesReads,
    fees_list_rates: forbidden,
  }),

  // flags
  admin("flags.error", "/flags", "Flags desk when the switch list fails", {
    ...base,
    ...flagsReads,
    flags_list: boom,
  }),
  admin("flags.forbidden", "/flags", "Flags desk for staff without flags.manage (no-access line)", {
    ...base,
    ...flagsReads,
    flags_list: forbidden,
  }),

  // reports
  admin(
    "reports.empty",
    "/reports",
    'Reports, Orders tab, for a window with no order ("no data yet" instead of zeros)',
    { ...base, admin_report_orders: ordersEmpty },
  ),
  admin(
    "reports.error",
    "/reports",
    "Reports, Orders tab, when the read fails (error with Retry)",
    { ...base, admin_report_orders: boom },
  ),
  admin(
    "reports.forbidden",
    "/reports",
    "Reports for staff without reports.view (no-access copy, no Retry)",
    { ...base, admin_report_orders: forbidden },
  ),

  // returns list
  admin(
    "returns.empty",
    "/returns",
    "Returns queue with no return request (empty state, overdue filter hidden)",
    { ...base, admin_returns_queue: returnsEmpty },
  ),
  admin("returns.error", "/returns", "Returns queue when the read fails (error with Retry)", {
    ...base,
    admin_returns_queue: boom,
  }),
  admin(
    "returns.forbidden",
    "/returns",
    "Returns queue for staff without returns.view (no-access copy, no Retry)",
    { ...base, admin_returns_queue: forbidden },
  ),
];

/**
 * Return detail states: /returns/$returnId renders only a side sheet (role="dialog") with no <main> landmark (an app
 * finding), so these wait for the dialog instead (`ready`).
 */
const SHEET = { ready: "[role='dialog']" };
export const RETURN_DETAIL: AuditEntry[] = [
  admin(
    "return-detail.not-found",
    `/returns/${RETURN_ID}`,
    "Return detail for an id that does not exist (not found)",
    { ...base, admin_return_detail: failWith(400, "not_found") },
    SHEET,
  ),
  admin(
    "return-detail.error",
    `/returns/${RETURN_ID}`,
    "Return detail when the read fails (error with Retry)",
    { ...base, admin_return_detail: boom },
    SHEET,
  ),
  admin(
    "return-detail.forbidden",
    `/returns/${RETURN_ID}`,
    "Return detail for staff without returns.view (no-access copy, no Retry)",
    { ...base, admin_return_detail: forbidden },
    SHEET,
  ),
];

ENTRIES.push(...RETURN_DETAIL);
