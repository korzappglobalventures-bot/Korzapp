// UI-ONLY MOCK DATA — wire to RPC later
//
// Vocabulary grounded in the real, already-built schema (no invented business values):
// - Fields and the exact CHECK-constraint values mirror support.grievance (docs/DBSCHEMA.md
//   section 19): `against_type`, `source`, `status` (received, acknowledged, investigating,
//   resolved, rejected, escalated), `acknowledge_due_at` = received_at + 48h and `resolve_due_at`
//   = received_at + 1 month (PRD section 8, "grievance officer (48h acknowledge, 1 month
//   resolve)"), `nch_reference`, `copy_sent_at`.
// - The real `oms.transition` seed for machine `grievance` (DBSCHEMA section 25.4) only wires
//   received -> acknowledged -> investigating -> resolved; there is no seeded edge to `rejected`
//   or `escalated` yet, so those two statuses appear here as pre-set fixture states, not as a
//   reachable action on this screen (the real workbench and its transition edges are "Not built",
//   C-66) -- this mock adds none of its own invented transitions beyond the task's four actions.
// - Filter tabs reuse the real statuses rather than inventing new ones: "Open" groups
//   received/acknowledged/investigating; "Acknowledge Due" is `received` (the only status still
//   racing the 48h clock); "NCH Escalated" is `escalated` OR a non-null `nch_reference`; "Closed"
//   is `rejected` (the real schema has no separate "closed" status; a rejected grievance needs no
//   further action, which is what "Closed" means on this screen).

export type GrievanceAgainstType = "seller" | "platform" | "delivery" | "listing" | "other";
export type GrievanceSource = "web_form" | "app" | "email" | "nch" | "phone" | "field";
export type GrievanceStatus =
  "received" | "acknowledged" | "investigating" | "resolved" | "rejected" | "escalated";

export type GrievanceHistoryKind = "acknowledged" | "resolved" | "copy_sent" | "nch_update";

export interface GrievanceHistoryEntry {
  id: string;
  kind: GrievanceHistoryKind;
  note: string;
  by: string;
  at: string;
}

export interface Grievance {
  id: string;
  grievanceNo: string;
  complainantName: string;
  complainantContactLast4: string;
  againstType: GrievanceAgainstType;
  sellerName: string | null;
  orderNo: string | null;
  source: GrievanceSource;
  nchReference: string | null;
  description: string;
  status: GrievanceStatus;
  receivedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  acknowledgeDueAt: string;
  resolveDueAt: string;
  copySentAt: string | null;
  resolution: string | null;
  handledBy: string | null;
  history: GrievanceHistoryEntry[];
}

const HOUR = 3_600_000;
const DAY = 86_400_000;
// Anchored to the real clock at module load (not a fixed calendar date) so the ack/resolve SLA
// overdue checks below stay correct however much later the tests actually run, same convention as
// ../delivery-exceptions/mock.ts's `sla_due_at` generation.
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

export const INITIAL_GRIEVANCES: Grievance[] = [
  {
    id: "gr-0001",
    grievanceNo: "G-2026-000101",
    complainantName: "Rekha Sharma",
    complainantContactLast4: "4821",
    againstType: "seller",
    sellerName: "Modern Electronics",
    orderNo: "ORD-98213",
    source: "web_form",
    nchReference: null,
    description: "Wireless earbuds arrived damaged; seller has not responded to two messages.",
    status: "received",
    receivedAt: iso(-46 * HOUR),
    acknowledgedAt: null,
    resolvedAt: null,
    acknowledgeDueAt: iso(-46 * HOUR + 48 * HOUR),
    resolveDueAt: iso(-46 * HOUR + 30 * DAY),
    copySentAt: null,
    resolution: null,
    handledBy: null,
    history: [],
  },
  {
    id: "gr-0002",
    grievanceNo: "G-2026-000102",
    complainantName: "Farhan Ali",
    complainantContactLast4: "7790",
    againstType: "delivery",
    sellerName: null,
    orderNo: "ORD-98340",
    source: "nch",
    nchReference: "NCH-2026-55210",
    description: "Order marked delivered but never received at the given address.",
    status: "escalated",
    receivedAt: iso(-10 * DAY),
    acknowledgedAt: iso(-9 * DAY + 20 * HOUR),
    resolvedAt: null,
    acknowledgeDueAt: iso(-10 * DAY + 48 * HOUR),
    resolveDueAt: iso(-10 * DAY + 30 * DAY),
    copySentAt: iso(-9 * DAY),
    resolution: null,
    handledBy: "You (Admin)",
    history: [
      {
        id: "h-0001",
        kind: "acknowledged",
        note: "Acknowledged within SLA; GPS and delivery photo requested from the courier.",
        by: "You (Admin)",
        at: iso(-9 * DAY + 20 * HOUR),
      },
      {
        id: "h-0002",
        kind: "copy_sent",
        note: "Recorded complaint copy emailed to the complainant.",
        by: "You (Admin)",
        at: iso(-9 * DAY),
      },
      {
        id: "h-0003",
        kind: "nch_update",
        note: "NCH reference logged; courier non-delivery report attached to the case file.",
        by: "You (Admin)",
        at: iso(-5 * DAY),
      },
    ],
  },
  {
    id: "gr-0003",
    grievanceNo: "G-2026-000103",
    complainantName: "Priyanka Deshmukh",
    complainantContactLast4: "3302",
    againstType: "listing",
    sellerName: "Desert Rose Cosmetics",
    orderNo: "ORD-97765",
    source: "app",
    nchReference: null,
    description: 'Listing claimed "dermatologist tested" with no certificate on the product page.',
    status: "investigating",
    receivedAt: iso(-6 * DAY),
    acknowledgedAt: iso(-5 * DAY - 18 * HOUR),
    resolvedAt: null,
    acknowledgeDueAt: iso(-6 * DAY + 48 * HOUR),
    resolveDueAt: iso(-6 * DAY + 30 * DAY),
    copySentAt: iso(-5 * DAY),
    resolution: null,
    handledBy: "You (Admin)",
    history: [
      {
        id: "h-0004",
        kind: "acknowledged",
        note: "Acknowledged; seller asked to submit the dermatological test certificate.",
        by: "You (Admin)",
        at: iso(-5 * DAY - 18 * HOUR),
      },
      {
        id: "h-0005",
        kind: "copy_sent",
        note: "Recorded complaint copy sent to the complainant by email.",
        by: "You (Admin)",
        at: iso(-5 * DAY),
      },
    ],
  },
  {
    id: "gr-0004",
    grievanceNo: "G-2026-000104",
    complainantName: "Suresh Nambiar",
    complainantContactLast4: "9043",
    againstType: "platform",
    sellerName: null,
    orderNo: null,
    source: "email",
    nchReference: null,
    description: "Unable to reach the grievance officer by phone for three days running.",
    status: "received",
    receivedAt: iso(-50 * HOUR),
    acknowledgedAt: null,
    resolvedAt: null,
    acknowledgeDueAt: iso(-50 * HOUR + 48 * HOUR),
    resolveDueAt: iso(-50 * HOUR + 30 * DAY),
    copySentAt: null,
    resolution: null,
    handledBy: null,
    history: [],
  },
  {
    id: "gr-0005",
    grievanceNo: "G-2026-000105",
    complainantName: "Ananya Gupta",
    complainantContactLast4: "6617",
    againstType: "seller",
    sellerName: "Sunrise Leather Works",
    orderNo: "ORD-96510",
    source: "phone",
    nchReference: null,
    description: "Charged for a leather bag that was cancelled before dispatch; refund not seen.",
    status: "resolved",
    receivedAt: iso(-20 * DAY),
    acknowledgedAt: iso(-19 * DAY - 12 * HOUR),
    resolvedAt: iso(-12 * DAY),
    acknowledgeDueAt: iso(-20 * DAY + 48 * HOUR),
    resolveDueAt: iso(-20 * DAY + 30 * DAY),
    copySentAt: iso(-19 * DAY),
    resolution: "Refund of the full order amount processed; seller's cancellation flow corrected.",
    handledBy: "You (Admin)",
    history: [
      {
        id: "h-0006",
        kind: "acknowledged",
        note: "Acknowledged within SLA.",
        by: "You (Admin)",
        at: iso(-19 * DAY - 12 * HOUR),
      },
      {
        id: "h-0007",
        kind: "copy_sent",
        note: "Recorded complaint copy sent to the complainant.",
        by: "You (Admin)",
        at: iso(-19 * DAY),
      },
      {
        id: "h-0008",
        kind: "resolved",
        note: "Refund of the full order amount processed; seller's cancellation flow corrected.",
        by: "You (Admin)",
        at: iso(-12 * DAY),
      },
    ],
  },
  {
    id: "gr-0006",
    grievanceNo: "G-2026-000106",
    complainantName: "Vikram Joshi",
    complainantContactLast4: "2275",
    againstType: "other",
    sellerName: null,
    orderNo: null,
    source: "field",
    nchReference: null,
    description: "Field agent visit misrepresented as a mandatory purchase requirement.",
    status: "rejected",
    receivedAt: iso(-35 * DAY),
    acknowledgedAt: iso(-34 * DAY - 10 * HOUR),
    resolvedAt: iso(-25 * DAY),
    acknowledgeDueAt: iso(-35 * DAY + 48 * HOUR),
    resolveDueAt: iso(-35 * DAY + 30 * DAY),
    copySentAt: iso(-34 * DAY),
    resolution: "Investigated; the field agent's visit log and recording do not support the claim.",
    handledBy: "You (Admin)",
    history: [
      {
        id: "h-0009",
        kind: "acknowledged",
        note: "Acknowledged within SLA.",
        by: "You (Admin)",
        at: iso(-34 * DAY - 10 * HOUR),
      },
      {
        id: "h-0010",
        kind: "resolved",
        note: "Investigated; the field agent's visit log and recording do not support the claim.",
        by: "You (Admin)",
        at: iso(-25 * DAY),
      },
    ],
  },
  {
    id: "gr-0007",
    grievanceNo: "G-2026-000107",
    complainantName: "Meera Pillai",
    complainantContactLast4: "5540",
    againstType: "seller",
    sellerName: "Golden Thread Embroidery",
    orderNo: "ORD-95180",
    source: "nch",
    nchReference: "NCH-2026-54977",
    description:
      "Counterfeit brand label on an embroidered cushion cover; seller refuses a return.",
    status: "acknowledged",
    receivedAt: iso(-3 * DAY),
    acknowledgedAt: iso(-2 * DAY - 14 * HOUR),
    resolvedAt: null,
    acknowledgeDueAt: iso(-3 * DAY + 48 * HOUR),
    resolveDueAt: iso(-3 * DAY + 30 * DAY),
    copySentAt: null,
    resolution: null,
    handledBy: "You (Admin)",
    history: [
      {
        id: "h-0011",
        kind: "acknowledged",
        note: "Acknowledged within SLA; cross-checking against the catalog governance takedown queue.",
        by: "You (Admin)",
        at: iso(-2 * DAY - 14 * HOUR),
      },
    ],
  },
  {
    id: "gr-0008",
    grievanceNo: "G-2026-000108",
    complainantName: "Arvind Kulkarni",
    complainantContactLast4: "8809",
    againstType: "delivery",
    sellerName: null,
    orderNo: "ORD-94820",
    source: "web_form",
    nchReference: null,
    description: "Hyperlocal partner delivered to the wrong floor and left without an OTP check.",
    status: "received",
    receivedAt: iso(-3 * HOUR),
    acknowledgedAt: null,
    resolvedAt: null,
    acknowledgeDueAt: iso(-3 * HOUR + 48 * HOUR),
    resolveDueAt: iso(-3 * HOUR + 30 * DAY),
    copySentAt: null,
    resolution: null,
    handledBy: null,
    history: [],
  },
];

export type GrievanceTab = "open" | "ack_due" | "nch_escalated" | "resolved" | "closed";

export function matchesTab(g: Grievance, tab: GrievanceTab): boolean {
  switch (tab) {
    case "open":
      return g.status === "received" || g.status === "acknowledged" || g.status === "investigating";
    case "ack_due":
      return g.status === "received";
    case "nch_escalated":
      return g.status === "escalated" || g.nchReference !== null;
    case "resolved":
      return g.status === "resolved";
    case "closed":
      return g.status === "rejected";
  }
}

export function listGrievances(
  tab: GrievanceTab,
  offset: number,
  limit: number,
): { items: Grievance[]; total: number } {
  const filtered = INITIAL_GRIEVANCES.filter((g) => matchesTab(g, tab));
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getMockGrievance(id: string): Grievance | null {
  const found = INITIAL_GRIEVANCES.find((g) => g.id === id);
  return found ? structuredClone(found) : null;
}

/** Only meaningful before acknowledgement: once acknowledged the 48h clock has already run its
 * course either way. `now` is a parameter, not an internal `Date.now()` call, so a React render
 * can pass one captured value instead of reading the clock on every call (same convention as
 * ../delivery-exceptions/mock.ts's `isSlaBreached`). */
export function isAckOverdue(
  g: Pick<Grievance, "status" | "acknowledgeDueAt">,
  now: number = Date.now(),
): boolean {
  return g.status === "received" && Date.parse(g.acknowledgeDueAt) < now;
}

/** Only meaningful while the grievance is still active (not resolved/rejected): a closed case is
 * no longer racing the one-month clock. */
export function isResolveOverdue(
  g: Pick<Grievance, "status" | "resolveDueAt">,
  now: number = Date.now(),
): boolean {
  return (
    (g.status === "received" || g.status === "acknowledged" || g.status === "investigating") &&
    Date.parse(g.resolveDueAt) < now
  );
}
