import { SELLER_ID } from "./fixtures-seller";

// Fake, low-entropy answers for the seller orders, fulfilment, invoice, notifications, payments and earnings
// screens (mocked backend only, see mock-backend.ts). Shapes follow apps/seller/src/features/{orders,fulfilment,
// notifications,finance,earnings}/schema.ts.

const ISO = "2026-12-10T10:00:00Z";
export const SHIPMENT_ID = "00000000-0000-4000-8000-000000000101";

export const order = (n: number, status = "confirmed", mode = "SELF") => ({
  shipment_id: `00000000-0000-4000-8000-00000000010${n}`,
  order_no: `KZ-TEST-000${n}`,
  status,
  delivery_mode: mode,
  payment_method: n % 2 ? "cod" : "prepaid",
  cod_amount_paise: n % 2 ? 49900 : 0,
  total_paise: 49900,
  item_count: 2,
  placed_at: ISO,
});

export const ordersMixed = {
  total: 45,
  limit: 20,
  offset: 0,
  items: [
    order(1, "confirmed"),
    order(2, "seller_accepted"),
    order(3, "packed"),
    order(4, "out_for_delivery"),
    order(5, "delivered"),
    order(6, "cancelled"),
  ],
};

export const ordersEmpty = { total: 0, limit: 20, offset: 0, items: [] };

export const orderDetail = (status: string, over: Record<string, unknown> = {}, mode = "SELF") => ({
  shipment_id: SHIPMENT_ID,
  order_no: "KZ-TEST-0001",
  status,
  delivery_mode: mode,
  slot: { day: "2026-12-12", label: "Evening", from: "17:00", to: "19:00" },
  payment_method: "cod",
  cod_amount_paise: 49900,
  total_paise: 49900,
  placed_at: ISO,
  items: [
    {
      title: "Test lamp",
      variant: { pack: "Set of 2" },
      qty: 2,
      unit_price_paise: 24950,
      line_total_paise: 49900,
    },
  ],
  ...over,
});

export const actions = (status: string, over: Record<string, unknown> = {}) => ({
  shipment_id: SHIPMENT_ID,
  status,
  delivery_mode: "SELF",
  is_made_to_order: false,
  has_pack_proof: false,
  pack_proof_path: null,
  next: [] as string[],
  dispatch_supported: true,
  has_invoice: false,
  timeline: [{ status: "confirmed", at: ISO }],
  delivery: null,
  ...over,
});

const delivery = (over: Record<string, unknown> = {}) => ({
  code_kind: "delivery",
  attempts_left: 5,
  locked_until: null,
  confirmed_at: null,
  confirmed_received_at: null,
  handed_to: null,
  gps_recorded: false,
  gps_accuracy_m: null,
  has_photo: false,
  photo_path: null,
  ...over,
});

export const DELIVERY_STATES: Record<string, ReturnType<typeof actions>> = {
  accepted: actions("seller_accepted", { next: ["add_pack_proof", "mark_packed"] }),
  acceptedWithProof: actions("seller_accepted", {
    next: ["add_pack_proof", "mark_packed"],
    has_pack_proof: true,
  }),
  production: actions("in_production", { is_made_to_order: true, next: ["mark_ready"] }),
  madeToOrder: actions("seller_accepted", { is_made_to_order: true, next: ["start_production"] }),
  packed: actions("packed", { has_pack_proof: true, next: ["dispatch"] }),
  packedNoDispatch: actions("packed", {
    has_pack_proof: true,
    next: [],
    dispatch_supported: false,
    delivery_mode: "COURIER",
  }),
  outForDelivery: actions("out_for_delivery", {
    next: ["confirm_delivery", "report_delivery_failed"],
    delivery: delivery(),
  }),
  pickupReady: actions("ready_for_pickup", {
    delivery_mode: "PICKUP",
    next: ["confirm_delivery"],
    delivery: delivery({ code_kind: "pickup" }),
  }),
  locked: actions("out_for_delivery", {
    next: ["confirm_delivery", "report_delivery_failed"],
    delivery: delivery({ attempts_left: 0, locked_until: "2099-01-01T10:00:00Z" }),
  }),
  failed: actions("delivery_failed", { next: ["retry_delivery"], delivery: delivery() }),
  delivered: actions("delivered", {
    has_invoice: true,
    delivery: delivery({
      confirmed_at: ISO,
      handed_to: "Test person",
      gps_recorded: true,
      has_photo: true,
    }),
  }),
};

export const invoice = {
  invoice_id: "00000000-0000-4000-8000-000000000601",
  number: "INV-TEST-0001",
  doc_type: "tax_invoice",
  status: "issued",
  issued_at: ISO,
  fy: "2026-27",
  seller: {
    legal_name: "Test Lamp Works",
    tax_id: "00TESTGST0000Z0",
    tax_segment: null,
    address: { line1: "1 Test Road", city: "Testville" },
    pincode: "000001",
  },
  customer: { name: "Test Buyer", line1: "2 Sample Lane", city: "Testville" },
  place_of_supply_state: "Test State",
  taxable_paise: 49900,
  cgst_paise: 0,
  sgst_paise: 0,
  igst_paise: 0,
  round_off_paise: 0,
  total_paise: 49900,
  irn: null,
  lines: [
    {
      description: "Test lamp",
      hsn: "9405",
      qty: 2,
      taxable_paise: 49900,
      gst_rate_bps: 0,
      cgst_paise: 0,
      sgst_paise: 0,
      igst_paise: 0,
    },
  ],
};
export const invoiceCancelledWithTax = {
  ...invoice,
  status: "cancelled",
  cgst_paise: 900,
  sgst_paise: 900,
  igst_paise: 1800,
  round_off_paise: -20,
};

// ---------- notifications ----------
const n = (
  id: number,
  kind: string,
  entity: "shipment" | "product" | "seller",
  read: boolean,
  params = {},
) => ({
  id: `00000000-0000-4000-8000-0000000007${String(id).padStart(2, "0")}`,
  kind,
  entity_type: entity,
  entity_id: SHIPMENT_ID,
  params,
  created_at: ISO,
  read,
});
export const notificationsMixed = {
  items: [
    n(1, "order_new", "shipment", false, { order_no: "KZ-TEST-0001" }),
    n(2, "order_update", "shipment", false, { order_no: "KZ-TEST-0002", status: "packed" }),
    n(3, "product_rejected", "product", false, { title: "Test lamp", reason: "Photo is blurry" }),
    n(4, "product_approved", "product", true, { title: "Test lamp" }),
    n(5, "kyc_info_needed", "seller", true, {}),
    n(6, "review_new", "product", true, { title: "Test lamp" }),
    n(7, "maker_revoked", "seller", true, {}),
    n(8, "something_new_from_a_newer_server", "seller", true, {}),
  ],
  next: { created_at: ISO, id: "00000000-0000-4000-8000-000000000799" },
  unread_count: 3,
};
export const notificationsAllRead = {
  ...notificationsMixed,
  items: notificationsMixed.items.slice(3),
  unread_count: 0,
  next: null,
};
export const notificationsEmpty = { items: [], next: null, unread_count: 0 };

// ---------- payments ----------
const bank = {
  id: "00000000-0000-4000-8000-000000000801",
  holder: "Test Lamp Works",
  ifsc: "TEST0000001",
  last4: "1234",
};
export const financeSummary = {
  seller_id: SELLER_ID,
  payable_paise: 100000,
  receivable_paise: 20000,
  reserved_paise: 5000,
  available_paise: 75000,
  in_progress_prepaid_net_paise: 30000,
  bank,
  bank_pending: null,
  open_request: null,
};
export const financeSummaryNoBank = {
  ...financeSummary,
  bank: null,
  available_paise: 0,
  reserved_paise: 0,
  in_progress_prepaid_net_paise: 0,
};
export const financeSummaryOpen = {
  ...financeSummary,
  bank_pending: { ...bank, last4: "9876", status: "pending" },
  open_request: {
    id: "00000000-0000-4000-8000-000000000802",
    amount_paise: 50000,
    status: "pending",
    requested_at: ISO,
  },
};

export const statementPage = {
  items: [
    {
      line_id: 1,
      direction: "C",
      amount_paise: 49401,
      account: "seller_payable",
      kind: "sale",
      status: "posted",
      at: ISO,
      source_type: "shipment",
      order_no: "KZ-TEST-0001",
      reference: null,
    },
    {
      line_id: 2,
      direction: "D",
      amount_paise: 20000,
      account: "seller_payable",
      kind: "payout",
      status: "posted",
      at: ISO,
      source_type: null,
      order_no: null,
      reference: "UTR0000001",
    },
    {
      line_id: 3,
      direction: "C",
      amount_paise: 10000,
      account: "seller_payable",
      kind: "sale",
      status: "pending",
      at: ISO,
      source_type: "shipment",
      order_no: "KZ-TEST-0003",
      reference: null,
    },
    {
      line_id: 4,
      direction: "D",
      amount_paise: 100,
      account: "unknown_account",
      kind: "x",
      status: "posted",
      at: ISO,
      source_type: null,
      order_no: null,
      reference: null,
    },
  ],
  next: { line_id: 4 },
};
export const listEmpty = { items: [], next: null };

export const settlementRequests = {
  items: [
    {
      id: "00000000-0000-4000-8000-000000000802",
      amount_paise: 50000,
      status: "pending",
      requested_at: ISO,
      reviewed_at: null,
      decision_reason: null,
      payout: null,
    },
    {
      id: "00000000-0000-4000-8000-000000000803",
      amount_paise: 30000,
      status: "paid",
      requested_at: ISO,
      reviewed_at: ISO,
      decision_reason: null,
      payout: { method: "imps", utr: "UTR0000002", transfer_date: "2026-12-11" },
    },
    {
      id: "00000000-0000-4000-8000-000000000804",
      amount_paise: 10000,
      status: "rejected",
      requested_at: ISO,
      reviewed_at: ISO,
      decision_reason: "Bank details need a check",
      payout: null,
    },
  ],
  next: null,
};

export const codAccount = {
  seller_id: SELLER_ID,
  totals: {
    delivered_shipments: 3,
    collected_paise: 149700,
    owed_paise: 148203,
    outstanding_paise: 98203,
  },
  remitted_paise: 50000,
  reconciled_paise: 40000,
  discrepancy_paise: 10000,
  receivables: [
    {
      shipment_id: SHIPMENT_ID,
      order_no: "KZ-TEST-0001",
      collected_paise: 49900,
      owed_paise: 49401,
      outstanding_paise: 49401,
      status: "open",
      since: ISO,
    },
  ],
  remittances: [
    {
      id: "00000000-0000-4000-8000-000000000810",
      amount_paise: 50000,
      method: "upi",
      reference: "REF0000001",
      received_on: "2026-12-11",
      status: "recorded",
    },
  ],
};
export const codEmpty = {
  ...codAccount,
  totals: { delivered_shipments: 0, collected_paise: 0, owed_paise: 0, outstanding_paise: 0 },
  remitted_paise: 0,
  reconciled_paise: 0,
  discrepancy_paise: 0,
  receivables: [],
  remittances: [],
};

export const depositFull = {
  seller_id: SELLER_ID,
  required_paise: 500000,
  balance_paise: 300000,
  outstanding_paise: 200000,
  refundable_paise: 100000,
  receivable_paise: 0,
  movements: [
    {
      id: 1,
      kind: "received",
      amount_paise: 300000,
      method: "upi",
      reference: "REF0000002",
      transfer_date: "2026-12-01",
      reason: null,
      at: ISO,
    },
    {
      id: 2,
      kind: "forfeited",
      amount_paise: 5000,
      method: null,
      reference: null,
      transfer_date: null,
      reason: "Test reason",
      at: ISO,
    },
  ],
  requests: [
    {
      id: "00000000-0000-4000-8000-000000000820",
      kind: "refund",
      amount_paise: 10000,
      reason: "Test refund",
      status: "pending",
      decision_note: null,
      created_at: ISO,
      version: 1,
    },
  ],
};
export const depositEmpty = {
  ...depositFull,
  required_paise: null,
  balance_paise: 0,
  outstanding_paise: 0,
  refundable_paise: 0,
  movements: [],
  requests: [],
};

export const activityPage = {
  items: [
    {
      id: 1,
      at: ISO,
      action: "finance.payout_recorded",
      actor_role: "finance",
      detail: { amount_paise: 30000, utr: "UTR0000002" },
    },
    { id: 2, at: ISO, action: "unknown.action", actor_role: null, detail: {} },
  ],
  next: null,
};

export const earningsWithItems = {
  seller_id: SELLER_ID,
  balances: {
    seller_payable: { posted_paise: 100000, pending_paise: 20000 },
    seller_receivable: { posted_paise: 5000, pending_paise: 1000 },
    seller_reserve: { posted_paise: 2000, pending_paise: 0 },
    seller_deposit_liability: { posted_paise: 300000, pending_paise: 0 },
  },
  totals: {
    in_progress: { shipments: 1, sales_paise: 49900, commission_paise: 499, net_paise: 49401 },
    delivered: { shipments: 3, sales_paise: 149700, commission_paise: 1497, net_paise: 148203 },
    not_counted: 2,
  },
  items: [
    {
      shipment_id: SHIPMENT_ID,
      order_no: "KZ-TEST-0001",
      status: "delivered",
      payment_method: "cod",
      delivery_mode: "SELF",
      counted: true,
      sales_paise: 49900,
      commission_paise: 499,
      net_paise: 49401,
      created_at: ISO,
    },
    {
      shipment_id: "00000000-0000-4000-8000-000000000102",
      order_no: "KZ-TEST-0002",
      status: "cancelled",
      payment_method: "prepaid",
      delivery_mode: "SELF",
      counted: false,
      sales_paise: 49900,
      commission_paise: 0,
      net_paise: 0,
      created_at: ISO,
    },
  ],
  next: { created_at: ISO, id: "00000000-0000-4000-8000-000000000102" },
};
export const earningsEmpty = {
  ...earningsWithItems,
  balances: {},
  totals: {
    in_progress: { shipments: 0, sales_paise: 0, commission_paise: 0, net_paise: 0 },
    delivered: { shipments: 0, sales_paise: 0, commission_paise: 0, net_paise: 0 },
    not_counted: 0,
  },
  items: [],
  next: null,
};
