// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding (no invented business values):
// - Account status is identity.user_profile.status, exact CHECK values: 'active' | 'suspended' |
//   'deletion_requested' | 'erased' (docs/DBSCHEMA.md identity section).
// - parties.customer_profile has almost no columns (user_id, default_address_id,
//   marketing_opt_in, created_at) and city/state live on parties.customer_address, not on the
//   profile itself -- order count, return/dispute count and the fraud/return-abuse flag are
//   necessarily desk-only derived fields, not real stored columns, same reasoning as the Sellers
//   Directory desk's seller-health metrics in earlier batches.
// - The fraud/return-abuse flag is conceptually the same concern as ../trust/mock.ts's Trust &
//   Safety desk, but this feature's mock.ts stays self-contained (no cross-feature import), same
//   convention as every other batch.
// - DPDP consent purposes mirror account/privacy.json's real storefront consent ledger
//   (compliance.consent_record, docs/DBSCHEMA.md section 20), shown here read-only.

export type CustomerAccountStatus = "active" | "suspended" | "deletion_requested" | "erased";

export interface CustomerRow {
  id: string;
  name: string;
  maskedPhone: string;
  city: string;
  stateCode: string;
  orderCount: number;
  returnDisputeCount: number;
  fraudFlag: boolean;
  accountStatus: CustomerAccountStatus;
}

export interface CustomerOrderSummary {
  orderNo: string;
  placedAt: string;
  statusLabel: string;
}

export interface CustomerTicketSummary {
  ticketNo: string;
  subject: string;
  statusLabel: string;
}

export type ConsentPurpose = "marketing" | "analytics" | "personalisation";

export interface CustomerConsent {
  purpose: ConsentPurpose;
  granted: boolean;
  updatedAt: string;
}

export interface CustomerDetail extends CustomerRow {
  recentOrders: CustomerOrderSummary[];
  recentTickets: CustomerTicketSummary[];
  consents: CustomerConsent[];
}

const DAY = 86_400_000;
// Anchored to the real clock at module load, not a fixed calendar date (same convention as the
// other Batch 9/10/11 mock files).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

const CUSTOMERS: CustomerDetail[] = [
  {
    id: "cus-0001",
    name: "Ananya Krishnan",
    maskedPhone: "+91 ******4821",
    city: "Bengaluru",
    stateCode: "KA",
    orderCount: 23,
    returnDisputeCount: 1,
    fraudFlag: false,
    accountStatus: "active",
    recentOrders: [
      { orderNo: "ORD-99410", placedAt: iso(-2 * DAY), statusLabel: "Delivered" },
      { orderNo: "ORD-98112", placedAt: iso(-20 * DAY), statusLabel: "Delivered" },
    ],
    recentTickets: [{ ticketNo: "TCK-0231", subject: "Late delivery", statusLabel: "Resolved" }],
    consents: [
      { purpose: "marketing", granted: true, updatedAt: iso(-90 * DAY) },
      { purpose: "analytics", granted: true, updatedAt: iso(-90 * DAY) },
      { purpose: "personalisation", granted: false, updatedAt: iso(-40 * DAY) },
    ],
  },
  {
    id: "cus-0002",
    name: "Ritesh Oberoi",
    maskedPhone: "+91 ******1142",
    city: "Pune",
    stateCode: "MH",
    orderCount: 11,
    returnDisputeCount: 4,
    fraudFlag: true,
    accountStatus: "active",
    recentOrders: [
      { orderNo: "ORD-99410", placedAt: iso(-18 * 3_600_000), statusLabel: "Out for delivery" },
    ],
    recentTickets: [],
    consents: [
      { purpose: "marketing", granted: false, updatedAt: iso(-200 * DAY) },
      { purpose: "analytics", granted: true, updatedAt: iso(-200 * DAY) },
      { purpose: "personalisation", granted: false, updatedAt: iso(-200 * DAY) },
    ],
  },
  {
    id: "cus-0003",
    name: "Devendra Pillai",
    maskedPhone: "+91 ******7731",
    city: "Chennai",
    stateCode: "TN",
    orderCount: 34,
    returnDisputeCount: 9,
    fraudFlag: true,
    accountStatus: "active",
    recentOrders: [{ orderNo: "ORD-98760", placedAt: iso(-12 * DAY), statusLabel: "Returned" }],
    recentTickets: [{ ticketNo: "TCK-0188", subject: "Return pickup delay", statusLabel: "Open" }],
    consents: [
      { purpose: "marketing", granted: true, updatedAt: iso(-150 * DAY) },
      { purpose: "analytics", granted: true, updatedAt: iso(-150 * DAY) },
      { purpose: "personalisation", granted: true, updatedAt: iso(-150 * DAY) },
    ],
  },
  {
    id: "cus-0004",
    name: "Ishita Rane",
    maskedPhone: "+91 ******2246",
    city: "Mumbai",
    stateCode: "MH",
    orderCount: 6,
    returnDisputeCount: 0,
    fraudFlag: false,
    accountStatus: "deletion_requested",
    recentOrders: [
      { orderNo: "ORD-99502", placedAt: iso(-4 * 3_600_000), statusLabel: "Confirmed" },
    ],
    recentTickets: [],
    consents: [
      { purpose: "marketing", granted: false, updatedAt: iso(-3 * DAY) },
      { purpose: "analytics", granted: false, updatedAt: iso(-3 * DAY) },
      { purpose: "personalisation", granted: false, updatedAt: iso(-3 * DAY) },
    ],
  },
  {
    id: "cus-0005",
    name: "Karan Malhotra",
    maskedPhone: "+91 ******2246",
    city: "Jaipur",
    stateCode: "RJ",
    orderCount: 2,
    returnDisputeCount: 1,
    fraudFlag: false,
    accountStatus: "suspended",
    recentOrders: [],
    recentTickets: [
      { ticketNo: "TCK-0099", subject: "Abusive language with support", statusLabel: "Closed" },
    ],
    consents: [
      { purpose: "marketing", granted: false, updatedAt: iso(-11 * DAY) },
      { purpose: "analytics", granted: true, updatedAt: iso(-11 * DAY) },
      { purpose: "personalisation", granted: false, updatedAt: iso(-11 * DAY) },
    ],
  },
  {
    id: "cus-0006",
    name: "Lakshmi Narayanan",
    maskedPhone: "+91 ******6672",
    city: "Hyderabad",
    stateCode: "TG",
    orderCount: 41,
    returnDisputeCount: 2,
    fraudFlag: false,
    accountStatus: "erased",
    recentOrders: [],
    recentTickets: [],
    consents: [
      { purpose: "marketing", granted: false, updatedAt: iso(-20 * DAY) },
      { purpose: "analytics", granted: false, updatedAt: iso(-20 * DAY) },
      { purpose: "personalisation", granted: false, updatedAt: iso(-20 * DAY) },
    ],
  },
  {
    id: "cus-0007",
    name: "Bela Thakkar",
    maskedPhone: "+91 ******5590",
    city: "Ahmedabad",
    stateCode: "GJ",
    orderCount: 8,
    returnDisputeCount: 5,
    fraudFlag: true,
    accountStatus: "active",
    recentOrders: [{ orderNo: "ORD-99120", placedAt: iso(-6 * DAY), statusLabel: "Delivered" }],
    recentTickets: [],
    consents: [
      { purpose: "marketing", granted: true, updatedAt: iso(-80 * DAY) },
      { purpose: "analytics", granted: true, updatedAt: iso(-80 * DAY) },
      { purpose: "personalisation", granted: true, updatedAt: iso(-80 * DAY) },
    ],
  },
];

export function searchCustomers(
  query: string,
  offset: number,
  limit: number,
): { items: CustomerRow[]; total: number } {
  const q = query.trim().toLowerCase();
  const filtered =
    q === ""
      ? CUSTOMERS
      : CUSTOMERS.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.maskedPhone.toLowerCase().includes(q) ||
            c.city.toLowerCase().includes(q),
        );
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}

export function getMockCustomer(id: string): CustomerDetail | null {
  const found = CUSTOMERS.find((c) => c.id === id);
  return found ? structuredClone(found) : null;
}
