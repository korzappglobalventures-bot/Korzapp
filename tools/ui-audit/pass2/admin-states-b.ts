// Audit pass 2: see tools/ui-audit/pass2/shared.ts.
// Empty, error and forbidden states of the trust, customers and catalog desks (the baseline saw only their default
// state). Each desk maps a PostgREST error whose `message` is "forbidden" (or "not_found" on a detail) to its own
// copy; any other message is the generic error. The HSN tab of /catalog-governance opens only by a click (tab state
// is not in the URL), so only its Categories tab is captured here.
import { failWith } from "../../../tests/e2e/helpers/mock-backend";
import { adminBase } from "../../../tests/e2e/helpers/fixtures-admin-core";
import type { AuditEntry } from "../manifest";
import { admin, boom, forbidden } from "./shared";

const base = adminBase;
const notFound = failWith(404, "not_found");

const CASE_ID = "tc-0001";
const CUSTOMER_ID = "cus-0001";
const WAVE_CATEGORY_ID = "c0128000-0000-7000-8000-000000000001";

// /catalog-governance reads the tree first; the HSN reads belong to the other tab but are answered so a stray read
// never shows up as an unmocked call.
const govEmpty = {
  admin_categories_list: {
    categories: [],
    licence_codes: ["bis", "cosmetics", "drug_licence", "fssai", "legal_metrology", "toys"],
    truncated: false,
  },
  admin_category_attributes: { own: [], inherited: [] },
  admin_hsn_rates: { items: [], next: null },
  admin_hsn_proposals: { items: [] },
};

export const ENTRIES: AuditEntry[] = [
  // ---------- /trust (api.trust_cases_list, 0206) ----------
  admin("trust.empty", "/trust", "Trust and safety desk with no case opened yet", {
    ...base,
    trust_cases_list: { items: [], next: null, counts: { open: 0, flagged: 0, dismissed: 0 } },
  }),
  admin("trust.error", "/trust", "Trust case list failed to load (500)", {
    ...base,
    trust_cases_list: boom,
  }),
  admin("trust.forbidden", "/trust", "Trust case list refused: staff lacks fraud.review", {
    ...base,
    trust_cases_list: forbidden,
  }),

  // ---------- /trust/$caseId (api.trust_case_detail) ----------
  admin("trust-detail.not-found", `/trust/${CASE_ID}`, "Trust case that does not exist", {
    ...base,
    trust_case_detail: notFound,
  }),
  admin("trust-detail.error", `/trust/${CASE_ID}`, "Trust case failed to load (500)", {
    ...base,
    trust_case_detail: boom,
  }),
  admin(
    "trust-detail.forbidden",
    `/trust/${CASE_ID}`,
    "Trust case refused: staff lacks fraud.review",
    {
      ...base,
      trust_case_detail: forbidden,
    },
  ),

  // ---------- /customers (api.admin_customers_list, 0127) ----------
  admin("customers.empty", "/customers", "Customer directory with no customers yet", {
    ...base,
    admin_customers_list: { items: [], next: null, total: 0, total_capped: false },
  }),
  admin("customers.error", "/customers", "Customer directory failed to load (500), retry offered", {
    ...base,
    admin_customers_list: boom,
  }),
  admin(
    "customers.forbidden",
    "/customers",
    "Customer directory refused: staff lacks customers.view",
    {
      ...base,
      admin_customers_list: forbidden,
    },
  ),

  // ---------- /customers/$customerId (api.admin_customer_detail) ----------
  admin("customer-detail.not-found", `/customers/${CUSTOMER_ID}`, "Customer that does not exist", {
    ...base,
    admin_customer_detail: notFound,
  }),
  admin(
    "customer-detail.error",
    `/customers/${CUSTOMER_ID}`,
    "Customer failed to load (500), retry offered",
    {
      ...base,
      admin_customer_detail: boom,
    },
  ),
  admin(
    "customer-detail.forbidden",
    `/customers/${CUSTOMER_ID}`,
    "Customer refused: staff lacks customers.view",
    { ...base, admin_customer_detail: forbidden },
  ),

  // ---------- /catalog-governance, Categories tab (api.admin_categories_list, 0128) ----------
  admin(
    "catalog-governance.empty",
    "/catalog-governance",
    "Catalog governance with no category yet",
    {
      ...base,
      ...govEmpty,
    },
  ),
  admin("catalog-governance.error", "/catalog-governance", "Category tree failed to load (500)", {
    ...base,
    ...govEmpty,
    admin_categories_list: boom,
  }),
  admin(
    "catalog-governance.forbidden",
    "/catalog-governance",
    "Category tree refused: staff lacks catalog.govern",
    { ...base, ...govEmpty, admin_categories_list: forbidden },
  ),

  // ---------- /catalog-waves (api.admin_categories_list, read only, 0129) ----------
  admin("catalog-waves.empty", "/catalog-waves", "Category waves with no category yet", {
    ...base,
    ...govEmpty,
  }),
  admin("catalog-waves.error", "/catalog-waves", "Category waves failed to load (500)", {
    ...base,
    ...govEmpty,
    admin_categories_list: boom,
  }),
  admin(
    "catalog-waves.forbidden",
    "/catalog-waves",
    "Category waves refused: staff lacks catalog.govern",
    {
      ...base,
      ...govEmpty,
      admin_categories_list: forbidden,
    },
  ),

  // /catalog-waves/$categoryId (api.admin_category_detail): its not-found, error and forbidden answers render without
  // a <main> landmark (category-wave-detail-view.tsx puts <main> only around the loaded page; app finding), so these
  // wait for the alert instead (`ready`).
  ...(
    [
      ["detail-not-found", notFound, "Category wave detail for an unknown category (not found)"],
      ["detail-error", boom, "Category wave detail failed to load (500)"],
      ["detail-forbidden", forbidden, "Category wave detail refused: staff lacks catalog.govern"],
    ] as const
  ).map(([state, reply, note]) =>
    admin(
      `catalog-waves.${state}`,
      `/catalog-waves/${WAVE_CATEGORY_ID}`,
      note,
      { ...base, ...govEmpty, admin_category_detail: reply },
      { ready: "[role='alert']" },
    ),
  ),
];
