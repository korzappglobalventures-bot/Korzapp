import { adminBase, orderDetail, ORDER_A } from "./fixtures-admin-core";
import { failWith, type MockFixture } from "./mock-backend";

// Fake answers for the wave 3 admin operations desks (order overrides 0240, config desk, KYC ticks, field visits, synonym restore).
// Shapes follow the zod parsers in apps/admin/src/features/<x>. Never a real database (see mock-backend.ts).

export const wave3Base: Record<string, MockFixture> = { ...adminBase };
export { ORDER_A, orderDetail, failWith };

const SHIP_A = "00000000-0000-4000-8000-000000040001";

export const overrideOptions = (over: Record<string, unknown> = {}) => ({
  order_id: ORDER_A,
  status: "confirmed",
  payment_method: "cod",
  can_force_cancel: true,
  cancel_block: null,
  can_fix_address: true,
  address_block: null,
  shipments: [
    {
      shipment_id: SHIP_A,
      delivery_mode: "SELF",
      status: "confirmed",
      can_change_mode: true,
      mode_block: null,
      allowed_modes: ["PICKUP"],
    },
  ],
  history: [
    {
      id: 7,
      action: "orders.override.fix_address",
      reason: "customer gave the wrong street",
      at: "2026-12-10T10:00:00Z",
      by_me: true,
      before: null,
      after: null,
    },
  ],
  ...over,
});

// ---- Config desk (0241; features/config/schema.ts) ----
export const configKeys = [
  { key: "wishlist.max_items", kind: "number", value_type: "int", allowed: null, is_prefix: false },
  {
    key: "returns.refund_trigger",
    kind: "text",
    value_type: "text",
    allowed: ["pickup", "qc"],
    is_prefix: false,
  },
  { key: "cod.enabled", kind: "boolean", value_type: "bool", allowed: null, is_prefix: false },
];
export const configProposal = (over: Record<string, unknown> = {}) => ({
  id: 7,
  key: "wishlist.max_items",
  action: "set",
  value: 10,
  value_type: "int",
  reason: "Cap the wishlist for the pilot",
  status: "pending",
  proposed_by_name: "Maker One",
  proposed_at: "2026-12-24T10:00:00Z",
  decided_by_name: null,
  decided_at: null,
  decision_reason: null,
  mine: false,
  can_decide: true,
  can_withdraw: false,
  current_value: null,
  stale: false,
  ...over,
});
export const configRow = (over: Record<string, unknown> = {}) => ({
  id: 3,
  key: "returns.refund_trigger",
  scope: "global",
  value: "qc",
  value_type: "text",
  status: "in_force",
  valid_from: "2026-12-16T09:58:09Z",
  valid_to: null,
  reason: "dev",
  created_at: "2026-12-16T09:58:09Z",
  created_by_name: "Staff One",
  approved_by_name: "Staff Two",
  known: true,
  ...over,
});
export const configFixtures = (over: Record<string, unknown> = {}) => ({
  ...wave3Base,
  admin_config_keys: configKeys,
  admin_config_proposals: {
    items: [
      configProposal(),
      configProposal({
        id: 8,
        key: "cod.enabled",
        action: "end",
        value: null,
        value_type: null,
        mine: true,
        can_decide: false,
        can_withdraw: true,
        stale: true,
      }),
    ],
  },
  admin_config_list: {
    items: [
      configRow(),
      configRow({
        id: 2,
        key: "env.name",
        value: "dev",
        status: "not_approved",
        approved_by_name: null,
        known: false,
      }),
    ],
    next: null,
  },
  admin_config_history: { key: "returns.refund_trigger", known: true, rows: [], proposals: [] },
  ...over,
});

// ---- Delivery proof photo (0242, Edge Function delivery-proof-url) ----
import * as Desks from "./fixtures-admin-desks";
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
export const DELIVERY_EXCEPTION = `/delivery-exceptions/${Desks.uid(1801)}`;
export const proofFixtures = (over: Record<string, unknown> = {}) => ({
  ...wave3Base,
  admin_delivery_exceptions_queue: Desks.exceptionQueue([Desks.exceptionItem(1)]),
  admin_delivery_exception_detail: Desks.exceptionDetail({
    proof: {
      method: "otp_photo",
      gps_recorded: true,
      gps_accuracy_m: 9,
      has_photo: true,
      handed_to: "Neighbour",
      captured_at: "2026-12-12T09:00:00Z",
      received_at: "2026-12-12T09:00:05Z",
      radius_check: "within",
      distance_to_dropoff_m: 40,
    },
  }),
  "fn:delivery-proof-url": { url: PIXEL, expires_in: 60 },
  ...over,
});

// ---- KYC pre-check ticks (0243; features/kyc/precheck.tsx) ----
import { kycReview, SELLER_A } from "./fixtures-admin-core";
export const precheck = (over: Record<string, unknown> = {}, ticked: string[] = []) => ({
  editable: true,
  items: [
    "name_matches",
    "pan_readable",
    "documents_clear",
    "bank_name_matches",
    "pickup_address_complete",
    "no_duplicate_shop",
  ].map((code) => ({
    code,
    ticked: ticked.includes(code),
    ticked_by_name: ticked.includes(code) ? "Reviewer One" : null,
    ticked_at: ticked.includes(code) ? "2026-12-24T10:00:00Z" : null,
    mine: ticked.includes(code) ? true : null,
  })),
  ...over,
});
export const KYC_PATH = `/kyc/${SELLER_A}`;
export const kycFixtures = (over: Record<string, unknown> = {}) => ({
  ...wave3Base,
  kyc_application: kycReview(),
  kyc_precheck_get: precheck({}, ["name_matches"]),
  kyc_precheck_set: precheck({}, ["name_matches", "pan_readable"]),
  ...over,
});

// ---- Field visits (0244; features/sellers/field-visits.tsx) ----
export const fieldVisits = (over: Record<string, unknown> = {}) => ({
  can_add: true,
  items: [
    {
      id: "v1",
      visited_on: "2026-12-10",
      outcome: "follow_up",
      note: "Stock room is small, check again",
      created_at: "2026-12-10T08:00:00Z",
      by_name: "Asha",
      by_me: false,
    },
  ],
  ...over,
});

// ---- Synonym restore (0245; features/search-synonyms) ----
export const SYNONYMS_PATH = "/search-synonyms";
export const synonymFixtures = (over: Record<string, unknown> = {}) => ({
  ...wave3Base,
  admin_synonyms_list: {
    items: [
      {
        id: 1,
        term: "kulhad",
        equivalents: ["clay cup", "matka cup"],
        locale: "hi",
        term_key: "kulhad",
        equivalent_keys: ["klay kup"],
        source: "staff",
        reviewed: false,
        version: 3,
        updated_at: "2026-12-16T10:00:00Z",
      },
    ],
    total: 1,
    next: null,
  },
  admin_synonym_history: {
    items: [
      {
        id: 7,
        at: "2026-12-16T11:00:00Z",
        action: "search.synonym.update",
        synonym_id: "1",
        reason: "typo fix",
        before: { term: "kulhad", equivalents: ["clay cup"], locale: "hi", reviewed: false },
        after: {
          term: "kulhad",
          equivalents: ["clay cup", "matka cup"],
          locale: "hi",
          reviewed: false,
        },
        by_me: false,
        restorable: true,
        current_version: 3,
      },
      {
        id: 6,
        at: "2026-12-16T10:00:00Z",
        action: "search.synonym.create",
        synonym_id: "1",
        reason: null,
        before: null,
        after: { term: "kulhad", equivalents: ["clay cup"], locale: "hi", reviewed: false },
        by_me: true,
        restorable: false,
        current_version: 3,
      },
    ],
    next_after: null,
  },
  ...over,
});
