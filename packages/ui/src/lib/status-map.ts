// The ONE status->appearance mapping for every status chip in every app (docs/DESIGN.md
// section 1.3). A page may NOT define its own colours for a status; it looks up this table.
// Status never relies on colour alone (WCAG 1.4.1): every entry carries a token, an icon and a
// label key (docs/DESIGN.md 1.2). Label text lives in packages/i18n, not here -- labelKey is
// resolved against the active locale's catalogue by the caller.
// No entry uses a spinner icon: a static spinner reads as "still loading". Waiting states use Clock (wave 1 T4).
import {
  CheckCircle2,
  Clock,
  XCircle,
  Hammer,
  MinusCircle,
  FlaskConical,
  Truck,
  PackageCheck,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Ban,
  PauseCircle,
  type LucideIcon,
} from "lucide-react";

/** Semantic tokens defined in packages/ui/src/styles/globals.css @theme inline block. */
export type StatusToken = "success" | "warning" | "destructive" | "info" | "muted" | "sponsored";

export interface StatusEntry {
  token: StatusToken;
  icon: LucideIcon;
  labelKey: string; // resolved via packages/i18n, e.g. "status.shipment.delivered"
}

export type Machine =
  | "shipment"
  | "order"
  | "return"
  | "qc_result"
  | "claim"
  | "commission_rate"
  | "commission_rate_request"
  | "payout"
  | "settlement_run"
  | "seller"
  | "seller_cod"
  | "kyc_document"
  | "payment"
  | "product"
  | "hsn_rate"
  | "takedown_case"
  | "category_gate"
  | "licence_checklist"
  | "grievance"
  | "trust_case"
  | "trust_risk"
  | "dark_pattern_audit"
  | "erasure_request"
  | "feature_flag"
  | "staff_membership"
  | "customer_account"
  | "content_page"
  | "settlement_request"
  | "ticket"
  | "review"
  | "cod_remittance";

/**
 * machine -> status -> appearance. Status values are the exact CHECK-constraint values from
 * docs/DBSCHEMA.md (shipment/return/seller transitions: section 25.4 seed; payment/settlement_run
 * /payout: sections 12 and 13.4; seller/kyc_document: section 6).
 */
export const statusMap: Record<Machine, Record<string, StatusEntry>> = {
  shipment: {
    pending_payment: { token: "warning", icon: Clock, labelKey: "status.shipment.pending_payment" },
    confirmed: { token: "warning", icon: Clock, labelKey: "status.shipment.confirmed" },
    seller_accepted: { token: "info", icon: Clock, labelKey: "status.shipment.seller_accepted" },
    in_production: { token: "info", icon: Hammer, labelKey: "status.shipment.in_production" },
    ready: { token: "warning", icon: PackageCheck, labelKey: "status.shipment.ready" },
    packed: { token: "warning", icon: PackageCheck, labelKey: "status.shipment.packed" },
    partner_booked: { token: "info", icon: Truck, labelKey: "status.shipment.partner_booked" },
    partner_assigned: { token: "info", icon: Truck, labelKey: "status.shipment.partner_assigned" },
    ready_for_pickup: {
      token: "warning",
      icon: PackageCheck,
      labelKey: "status.shipment.ready_for_pickup",
    },
    ready_to_ship: {
      token: "warning",
      icon: PackageCheck,
      labelKey: "status.shipment.ready_to_ship",
    },
    out_for_delivery: { token: "info", icon: Truck, labelKey: "status.shipment.out_for_delivery" },
    picked_up: { token: "info", icon: Truck, labelKey: "status.shipment.picked_up" },
    in_transit: { token: "info", icon: Truck, labelKey: "status.shipment.in_transit" },
    delivered: { token: "success", icon: CheckCircle2, labelKey: "status.shipment.delivered" },
    picked_up_by_customer: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.shipment.picked_up_by_customer",
    },
    delivered_disputed: {
      token: "destructive",
      icon: AlertTriangle,
      labelKey: "status.shipment.delivered_disputed",
    },
    delivery_failed: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.shipment.delivery_failed",
    },
    returned_to_seller: {
      token: "muted",
      icon: RotateCcw,
      labelKey: "status.shipment.returned_to_seller",
    },
    rto_initiated: { token: "warning", icon: RotateCcw, labelKey: "status.shipment.rto_initiated" },
    rto_in_transit: { token: "info", icon: RotateCcw, labelKey: "status.shipment.rto_in_transit" },
    rto_received: { token: "muted", icon: RotateCcw, labelKey: "status.shipment.rto_received" },
    rto_delivered: { token: "muted", icon: RotateCcw, labelKey: "status.shipment.rto_delivered" },
    pickup_expired: {
      token: "muted",
      icon: MinusCircle,
      labelKey: "status.shipment.pickup_expired",
    },
    cancelled: { token: "destructive", icon: Ban, labelKey: "status.shipment.cancelled" },
    capacity_rejected: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.shipment.capacity_rejected",
    },
    partner_unavailable: {
      token: "warning",
      icon: AlertTriangle,
      labelKey: "status.shipment.partner_unavailable",
    },
    mode_changed: { token: "info", icon: Clock, labelKey: "status.shipment.mode_changed" },
    payment_failed: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.shipment.payment_failed",
    },
    lost_in_transit: {
      token: "destructive",
      icon: AlertTriangle,
      labelKey: "status.shipment.lost_in_transit",
    },
    damaged_in_transit: {
      token: "destructive",
      icon: AlertTriangle,
      labelKey: "status.shipment.damaged_in_transit",
    },
    settlement_eligible: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.shipment.settlement_eligible",
    },
  },
  order: {
    // Order-level states are derived from shipment states and still [TBD] -- see
    // docs/DBSCHEMA.md section 29 / docs/PHASES.md section 15. Placeholder entries only.
    placed: { token: "info", icon: Clock, labelKey: "status.order.placed" },
    // oms.order.status CHECK values (docs/DBSCHEMA.md section 11.2, migration 0011).
    pending_payment: { token: "warning", icon: Clock, labelKey: "status.order.pending_payment" },
    confirmed: { token: "success", icon: CheckCircle2, labelKey: "status.order.confirmed" },
    payment_failed: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.order.payment_failed",
    },
    payment_expired: {
      token: "muted",
      icon: MinusCircle,
      labelKey: "status.order.payment_expired",
    },
    cancelled_late_capture: {
      token: "destructive",
      icon: Ban,
      labelKey: "status.order.cancelled_late_capture",
    },
    closed: { token: "muted", icon: MinusCircle, labelKey: "status.order.closed" },
    completed: { token: "success", icon: CheckCircle2, labelKey: "status.order.completed" },
    cancelled: { token: "destructive", icon: Ban, labelKey: "status.order.cancelled" },
  },
  // returns.return_request.status CHECK values (docs/DBSCHEMA.md section 19, migration 0019).
  // The previous entries here (a 6-value set including a bare "qc_failed") did not match that
  // CHECK constraint; no caller had wired this machine up yet, so corrected rather than kept.
  return: {
    return_requested: { token: "warning", icon: Clock, labelKey: "status.return.return_requested" },
    pickup_scheduled: { token: "info", icon: Truck, labelKey: "status.return.pickup_scheduled" },
    dropoff_pending: { token: "info", icon: Truck, labelKey: "status.return.dropoff_pending" },
    return_picked_up: { token: "info", icon: Truck, labelKey: "status.return.return_picked_up" },
    qc_passed: { token: "success", icon: CheckCircle2, labelKey: "status.return.qc_passed" },
    qc_failed_claim: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.return.qc_failed_claim",
    },
    refunded: { token: "success", icon: CheckCircle2, labelKey: "status.return.refunded" },
    refund_denied: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.return.refund_denied",
    },
    pickup_rejected: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.return.pickup_rejected",
    },
    return_cancelled: { token: "muted", icon: Ban, labelKey: "status.return.return_cancelled" },
    not_returnable: {
      token: "muted",
      icon: MinusCircle,
      labelKey: "status.return.not_returnable",
    },
  },
  // returns.qc_result.outcome CHECK values.
  qc_result: {
    pass: { token: "success", icon: CheckCircle2, labelKey: "status.qc_result.pass" },
    fail: { token: "destructive", icon: XCircle, labelKey: "status.qc_result.fail" },
    partial: { token: "warning", icon: AlertTriangle, labelKey: "status.qc_result.partial" },
  },
  // returns.claim.status CHECK values.
  claim: {
    open: { token: "warning", icon: Clock, labelKey: "status.claim.open" },
    approved: { token: "success", icon: CheckCircle2, labelKey: "status.claim.approved" },
    rejected: { token: "destructive", icon: XCircle, labelKey: "status.claim.rejected" },
    recovered: { token: "success", icon: RotateCcw, labelKey: "status.claim.recovered" },
    written_off: { token: "muted", icon: MinusCircle, labelKey: "status.claim.written_off" },
  },
  // Derived from pricing.commission_rate's `valid` tstzrange (docs/DBSCHEMA.md section 8); there is
  // no status column to read, so this machine's keys are display states, not a CHECK constraint.
  commission_rate: {
    scheduled: { token: "info", icon: Clock, labelKey: "status.commission_rate.scheduled" },
    active: { token: "success", icon: CheckCircle2, labelKey: "status.commission_rate.active" },
    expired: { token: "muted", icon: MinusCircle, labelKey: "status.commission_rate.expired" },
  },
  // pricing.commission_rate_request.status CHECK values.
  commission_rate_request: {
    pending: { token: "warning", icon: Clock, labelKey: "status.commission_rate_request.pending" },
    approved: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.commission_rate_request.approved",
    },
    rejected: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.commission_rate_request.rejected",
    },
    withdrawn: {
      token: "muted",
      icon: MinusCircle,
      labelKey: "status.commission_rate_request.withdrawn",
    },
  },
  payment: {
    created: { token: "info", icon: Clock, labelKey: "status.payment.created" },
    pending: { token: "warning", icon: Clock, labelKey: "status.payment.pending" },
    captured: { token: "success", icon: CheckCircle2, labelKey: "status.payment.captured" },
    failed: { token: "destructive", icon: XCircle, labelKey: "status.payment.failed" },
    expired: { token: "muted", icon: MinusCircle, labelKey: "status.payment.expired" },
    refunded_partial: {
      token: "warning",
      icon: RotateCcw,
      labelKey: "status.payment.refunded_partial",
    },
    refunded_full: { token: "success", icon: RotateCcw, labelKey: "status.payment.refunded_full" },
  },
  payout: {
    pending: { token: "warning", icon: Clock, labelKey: "status.payout.pending" },
    released: { token: "info", icon: Clock, labelKey: "status.payout.released" },
    posted: { token: "success", icon: CheckCircle2, labelKey: "status.payout.posted" },
    failed: { token: "destructive", icon: XCircle, labelKey: "status.payout.failed" },
    requeued: { token: "warning", icon: RotateCcw, labelKey: "status.payout.requeued" },
    manual: { token: "warning", icon: AlertTriangle, labelKey: "status.payout.manual" },
  },
  settlement_run: {
    draft: { token: "muted", icon: MinusCircle, labelKey: "status.settlement_run.draft" },
    previewed: { token: "info", icon: Clock, labelKey: "status.settlement_run.previewed" },
    approved: { token: "success", icon: CheckCircle2, labelKey: "status.settlement_run.approved" },
    executing: { token: "info", icon: Clock, labelKey: "status.settlement_run.executing" },
    completed: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.settlement_run.completed",
    },
    failed: { token: "destructive", icon: XCircle, labelKey: "status.settlement_run.failed" },
    cancelled: { token: "destructive", icon: Ban, labelKey: "status.settlement_run.cancelled" },
  },
  // Seller application/account states: docs/DBSCHEMA.md C-40 (migration 0046), not the earlier
  // draft/kyc_submitted/kyc_review/offboarded names this table used before that rename.
  seller: {
    applied: { token: "muted", icon: MinusCircle, labelKey: "status.seller.applied" },
    kyc_pending: { token: "warning", icon: Clock, labelKey: "status.seller.kyc_pending" },
    kyc_info_needed: {
      token: "warning",
      icon: AlertTriangle,
      labelKey: "status.seller.kyc_info_needed",
    },
    approved: { token: "success", icon: ShieldCheck, labelKey: "status.seller.approved" },
    live: { token: "success", icon: CheckCircle2, labelKey: "status.seller.live" },
    warned: { token: "warning", icon: AlertTriangle, labelKey: "status.seller.warned" },
    on_hold: { token: "warning", icon: PauseCircle, labelKey: "status.seller.on_hold" },
    rejected: { token: "destructive", icon: ShieldAlert, labelKey: "status.seller.rejected" },
    suspended: { token: "destructive", icon: Ban, labelKey: "status.seller.suspended" },
    closed: { token: "muted", icon: MinusCircle, labelKey: "status.seller.closed" },
  },
  seller_cod: {
    disabled: { token: "muted", icon: MinusCircle, labelKey: "status.seller_cod.disabled" },
    eligible: { token: "info", icon: Clock, labelKey: "status.seller_cod.eligible" },
    enabled: { token: "success", icon: CheckCircle2, labelKey: "status.seller_cod.enabled" },
    blocked: { token: "destructive", icon: Ban, labelKey: "status.seller_cod.blocked" },
    cod_off: { token: "muted", icon: MinusCircle, labelKey: "status.seller_cod.cod_off" },
    cod_on: { token: "success", icon: CheckCircle2, labelKey: "status.seller_cod.cod_on" },
    cod_paused: { token: "warning", icon: PauseCircle, labelKey: "status.seller_cod.cod_paused" },
  },
  kyc_document: {
    uploaded: { token: "info", icon: Clock, labelKey: "status.kyc_document.uploaded" },
    verified: { token: "success", icon: ShieldCheck, labelKey: "status.kyc_document.verified" },
    rejected: { token: "destructive", icon: ShieldAlert, labelKey: "status.kyc_document.rejected" },
    expired: { token: "muted", icon: MinusCircle, labelKey: "status.kyc_document.expired" },
  },
  // catalog.product.status CHECK values (apps/seller/src/features/products/filters.ts
  // PRODUCT_STATUSES; docs/DBSCHEMA.md catalog section).
  product: {
    draft: { token: "muted", icon: MinusCircle, labelKey: "status.product.draft" },
    in_review: { token: "info", icon: Clock, labelKey: "status.product.in_review" },
    published: { token: "success", icon: CheckCircle2, labelKey: "status.product.published" },
    paused: { token: "warning", icon: PauseCircle, labelKey: "status.product.paused" },
    rejected: { token: "destructive", icon: XCircle, labelKey: "status.product.rejected" },
    archived: { token: "muted", icon: MinusCircle, labelKey: "status.product.archived" },
  },
  // Derived from catalog.hsn_rate's `valid` tstzrange (docs/DBSCHEMA.md section 7), same shape as
  // commission_rate above: there is no status column, so these keys are display states.
  hsn_rate: {
    scheduled: { token: "info", icon: Clock, labelKey: "status.hsn_rate.scheduled" },
    active: { token: "success", icon: CheckCircle2, labelKey: "status.hsn_rate.active" },
    expired: { token: "muted", icon: MinusCircle, labelKey: "status.hsn_rate.expired" },
  },
  // The catalog governance takedown desk (PRD "duplicate merge, IP and counterfeit takedown
  // desk") has no migration yet (CLAUDE.md "Not built"); these are mock-only UI states.
  takedown_case: {
    open: { token: "warning", icon: Clock, labelKey: "status.takedown_case.open" },
    action_taken: {
      token: "destructive",
      icon: Ban,
      labelKey: "status.takedown_case.action_taken",
    },
    dismissed: { token: "muted", icon: MinusCircle, labelKey: "status.takedown_case.dismissed" },
  },
  // Derived from catalog.category.active (docs/DBSCHEMA.md section 7); "gated" is this screen's
  // display name for a category that has been taken off active, not a separate column.
  category_gate: {
    active: { token: "success", icon: CheckCircle2, labelKey: "status.category_gate.active" },
    gated: { token: "destructive", icon: Ban, labelKey: "status.category_gate.gated" },
  },
  // The category waves and gates desk's per-seller licence checklist (PRD "Category waves and
  // gates") has no migration yet (CLAUDE.md "Not built"); these are mock-only UI states.
  licence_checklist: {
    verified: {
      token: "success",
      icon: ShieldCheck,
      labelKey: "status.licence_checklist.verified",
    },
    pending: { token: "warning", icon: Clock, labelKey: "status.licence_checklist.pending" },
    missing: {
      token: "destructive",
      icon: ShieldAlert,
      labelKey: "status.licence_checklist.missing",
    },
  },
  // support.grievance's exact CHECK-constraint values (docs/DBSCHEMA.md section 19).
  grievance: {
    received: { token: "warning", icon: Clock, labelKey: "status.grievance.received" },
    acknowledged: { token: "info", icon: Clock, labelKey: "status.grievance.acknowledged" },
    investigating: { token: "info", icon: Clock, labelKey: "status.grievance.investigating" },
    resolved: { token: "success", icon: CheckCircle2, labelKey: "status.grievance.resolved" },
    rejected: { token: "muted", icon: MinusCircle, labelKey: "status.grievance.rejected" },
    escalated: {
      token: "destructive",
      icon: AlertTriangle,
      labelKey: "status.grievance.escalated",
    },
  },
  // The Trust & Safety desk (PRD "fraud queues") has no migration yet (CLAUDE.md "Not built");
  // these are mock-only UI states, same reasoning as takedown_case and licence_checklist.
  trust_case: {
    open: { token: "warning", icon: Clock, labelKey: "status.trust_case.open" },
    flagged: { token: "destructive", icon: AlertTriangle, labelKey: "status.trust_case.flagged" },
    cod_frozen: { token: "destructive", icon: Ban, labelKey: "status.trust_case.cod_frozen" },
    reviews_suspended: {
      token: "warning",
      icon: PauseCircle,
      labelKey: "status.trust_case.reviews_suspended",
    },
    dismissed: { token: "muted", icon: MinusCircle, labelKey: "status.trust_case.dismissed" },
  },
  // Same desk; a severity signal, not a lifecycle state, so it has no CHECK-constraint backing.
  trust_risk: {
    low: { token: "success", icon: ShieldCheck, labelKey: "status.trust_risk.low" },
    medium: { token: "warning", icon: AlertTriangle, labelKey: "status.trust_risk.medium" },
    high: { token: "destructive", icon: ShieldAlert, labelKey: "status.trust_risk.high" },
  },
  // compliance.dark_pattern_audit.result CHECK values (docs/DBSCHEMA.md section 20).
  dark_pattern_audit: {
    pass: { token: "success", icon: CheckCircle2, labelKey: "status.dark_pattern_audit.pass" },
    pass_with_actions: {
      token: "warning",
      icon: AlertTriangle,
      labelKey: "status.dark_pattern_audit.pass_with_actions",
    },
    fail: { token: "destructive", icon: XCircle, labelKey: "status.dark_pattern_audit.fail" },
  },
  // compliance.erasure_request has no full DDL in docs/DBSCHEMA.md (only the prose states in
  // C-63: a pending request, its cooling-off, the blockers, and completion); these three keys are
  // a direct read of that prose, not invented.
  erasure_request: {
    pending: { token: "warning", icon: Clock, labelKey: "status.erasure_request.pending" },
    blocked: { token: "destructive", icon: Ban, labelKey: "status.erasure_request.blocked" },
    completed: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.erasure_request.completed",
    },
  },
  // Derived from platform.feature_flag's `enabled` boolean (docs/DBSCHEMA.md section 21.2); same
  // shape as commission_rate and hsn_rate above, there is no status column to read.
  feature_flag: {
    enabled: { token: "success", icon: CheckCircle2, labelKey: "status.feature_flag.enabled" },
    disabled: { token: "muted", icon: MinusCircle, labelKey: "status.feature_flag.disabled" },
  },
  // identity.staff_membership.status CHECK values (docs/DBSCHEMA.md identity section).
  staff_membership: {
    invited: { token: "info", icon: Clock, labelKey: "status.staff_membership.invited" },
    active: { token: "success", icon: CheckCircle2, labelKey: "status.staff_membership.active" },
    suspended: {
      token: "destructive",
      icon: Ban,
      labelKey: "status.staff_membership.suspended",
    },
    removed: { token: "muted", icon: MinusCircle, labelKey: "status.staff_membership.removed" },
  },
  // identity.user_profile.status CHECK values (docs/DBSCHEMA.md identity section).
  customer_account: {
    active: { token: "success", icon: CheckCircle2, labelKey: "status.customer_account.active" },
    suspended: {
      token: "destructive",
      icon: Ban,
      labelKey: "status.customer_account.suspended",
    },
    deletion_requested: {
      token: "warning",
      icon: Clock,
      labelKey: "status.customer_account.deletion_requested",
    },
    erased: { token: "muted", icon: MinusCircle, labelKey: "status.customer_account.erased" },
  },
  // mock-only: static/legal pages have no backing table yet (docs/DBSCHEMA.md has no
  // static_page/legal_page schema -- only /cms's growth.home_banner/collection, which is a
  // different desk). published/draft here is this UI-only screen's own vocabulary.
  content_page: {
    draft: { token: "muted", icon: MinusCircle, labelKey: "status.content_page.draft" },
    published: { token: "success", icon: CheckCircle2, labelKey: "status.content_page.published" },
  },
  // A seller's payout (settlement) request: api.seller_finance / admin settlement queue (0073, C-74).
  settlement_request: {
    pending: { token: "warning", icon: Clock, labelKey: "status.settlement_request.pending" },
    approved: { token: "info", icon: CheckCircle2, labelKey: "status.settlement_request.approved" },
    processing: { token: "info", icon: Clock, labelKey: "status.settlement_request.processing" },
    completed: {
      token: "success",
      icon: CheckCircle2,
      labelKey: "status.settlement_request.completed",
    },
    rejected: {
      token: "destructive",
      icon: XCircle,
      labelKey: "status.settlement_request.rejected",
    },
    failed: { token: "destructive", icon: XCircle, labelKey: "status.settlement_request.failed" },
    cancelled: { token: "muted", icon: Ban, labelKey: "status.settlement_request.cancelled" },
  },
  // support.ticket.status CHECK values (0076, C-76).
  ticket: {
    open: { token: "info", icon: Clock, labelKey: "status.ticket.open" },
    pending_customer: { token: "muted", icon: Clock, labelKey: "status.ticket.pending_customer" },
    pending_seller: {
      token: "warning",
      icon: AlertTriangle,
      labelKey: "status.ticket.pending_seller",
    },
    pending_internal: { token: "info", icon: Clock, labelKey: "status.ticket.pending_internal" },
    resolved: { token: "success", icon: CheckCircle2, labelKey: "status.ticket.resolved" },
    closed: { token: "muted", icon: MinusCircle, labelKey: "status.ticket.closed" },
  },
  // reviews.review.status CHECK values (0077, C-78).
  review: {
    pending: { token: "warning", icon: Clock, labelKey: "status.review.pending" },
    published: { token: "success", icon: CheckCircle2, labelKey: "status.review.published" },
    rejected: { token: "destructive", icon: XCircle, labelKey: "status.review.rejected" },
    removed: { token: "muted", icon: Ban, labelKey: "status.review.removed" },
  },
  // A COD remittance owed by the seller (0073, C-74): open, partly netted, settled.
  cod_remittance: {
    open: { token: "warning", icon: Clock, labelKey: "status.cod_remittance.open" },
    partially_netted: {
      token: "info",
      icon: PauseCircle,
      labelKey: "status.cod_remittance.partially_netted",
    },
    settled: { token: "success", icon: CheckCircle2, labelKey: "status.cod_remittance.settled" },
  },
};

/** Looks up one status entry; throws loudly in dev rather than silently falling back to a colour. */
export function getStatus(machine: Machine, status: string): StatusEntry {
  const entry = statusMap[machine]?.[status];
  if (!entry) {
    throw new Error(
      `unknown_status: no statusMap entry for ${machine}.${status} (docs/DESIGN.md section 1.3)`,
    );
  }
  return entry;
}

// Reserved tokens used outside statusMap but belonging to the same system (docs/DESIGN.md 1.3):
// "sponsored" (ads, Wave 2) pairs the --sponsored token with the literal word "Sponsored", never
// a statusMap entry on its own since it is a placement label, not a lifecycle state.
export const sponsoredLabelKey = "label.sponsored";

// "Test / mock mode" (sandbox payments, internal builds only): warning token + flask icon.
export const sandboxModeEntry: StatusEntry = {
  token: "warning",
  icon: FlaskConical,
  labelKey: "label.sandbox_mode",
};
