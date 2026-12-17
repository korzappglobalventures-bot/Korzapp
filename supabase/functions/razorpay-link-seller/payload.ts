// Pure builders and validators for razorpay-link-seller (docs/RAZORPAY-PLAN.md S4). No I/O, no logging, no secrets of its own.
//
// EVERY Razorpay Route field name below is [UNVERIFIED]: written from the plan's description of the linked-account API, never checked against
// a live sandbox (no keys exist yet). The first test-mode run (docs/runbooks/razorpay-test-mode-checklist.md) must confirm each one. Fields
// marked [UNVERIFIED] are the ones most likely to differ: reference_id, profile.category/subcategory, legal_info, the state name format,
// stakeholder kyc.pan, product_name "route", tnc_accepted, settlements.*, activation_status values and requirements[].field_reference.

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const ACCOUNT_NO_RE = /^[0-9]{9,18}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@.]{2,24}$/;
const PROVIDER_ID_RE = /^[A-Za-z0-9_]{3,64}$/;

export type PanCheck = "ok" | "malformed" | "not_individual";

/** The 4th letter of a PAN is the holder type: P = individual. Only individuals are linked automatically (a company or firm needs a different
 * stakeholder and document set: staff handle those, RAZORPAY-PLAN S4). */
export function checkPan(pan: string): PanCheck {
  const v = pan.trim().toUpperCase();
  if (!PAN_RE.test(v)) return "malformed";
  return v[3] === "P" ? "ok" : "not_individual";
}

export function checkBank(account: string, ifsc: string): boolean {
  return ACCOUNT_NO_RE.test(account.trim()) && IFSC_RE.test(ifsc.trim().toUpperCase());
}

/** A pseudo-address made by the platform for phone-only sign-in must never reach the provider. */
export function usableEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e)) return null;
  if (/\.(internal|invalid|local|test|example)$/.test(e)) return null;
  return e;
}

/** "+919876543210" -> "9876543210" ([UNVERIFIED] whether the provider wants national digits or E.164). */
export function nationalPhone(e164: unknown): string | null {
  if (typeof e164 !== "string") return null;
  const m = /^\+91([6-9][0-9]{9})$/.exec(e164.trim());
  return m ? (m[1] as string) : null;
}

export const GST_STATE_NAMES: Record<string, string> = {
  "01": "JAMMU AND KASHMIR",
  "02": "HIMACHAL PRADESH",
  "03": "PUNJAB",
  "04": "CHANDIGARH",
  "05": "UTTARAKHAND",
  "06": "HARYANA",
  "07": "DELHI",
  "08": "RAJASTHAN",
  "09": "UTTAR PRADESH",
  "10": "BIHAR",
  "11": "SIKKIM",
  "12": "ARUNACHAL PRADESH",
  "13": "NAGALAND",
  "14": "MANIPUR",
  "15": "MIZORAM",
  "16": "TRIPURA",
  "17": "MEGHALAYA",
  "18": "ASSAM",
  "19": "WEST BENGAL",
  "20": "JHARKHAND",
  "21": "ODISHA",
  "22": "CHHATTISGARH",
  "23": "MADHYA PRADESH",
  "24": "GUJARAT",
  "26": "DADRA AND NAGAR HAVELI AND DAMAN AND DIU",
  "27": "MAHARASHTRA",
  "29": "KARNATAKA",
  "30": "GOA",
  "31": "LAKSHADWEEP",
  "32": "KERALA",
  "33": "TAMIL NADU",
  "34": "PUDUCHERRY",
  "35": "ANDAMAN AND NICOBAR ISLANDS",
  "36": "TELANGANA",
  "37": "ANDHRA PRADESH",
  "38": "LADAKH",
};

export interface LinkContext {
  seller_id: string;
  state: string;
  epoch: number;
  attempts: number;
  resubmit: boolean;
  pa_account_id: string | null;
  pa_stakeholder_id: string | null;
  pa_product_id: string | null;
  bank_account_id_sent: string | null;
  seller: {
    display_name: string | null;
    legal_name: string | null;
    tax_segment: string | null;
    gstin: string | null;
  };
  owner: { email: string | null; phone_e164: string | null };
  address: { address: Record<string, unknown>; pincode: string } | null;
  bank: { id: string; holder: string; ifsc: string; last4: string } | null;
  pan_present: boolean;
  config: { category: string | null; subcategory: string | null; business_type: string | null };
}

/** Narrow the database answer to what we use; anything else is a bad_context (a deploy mismatch), never a guess. */
export function parseContext(raw: unknown): LinkContext | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const o = (k: string): Record<string, unknown> | null =>
    r[k] && typeof r[k] === "object" ? (r[k] as Record<string, unknown>) : null;
  const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
  const id = (v: unknown): string | null =>
    typeof v === "string" && PROVIDER_ID_RE.test(v) ? v : null;
  const seller = o("seller");
  const owner = o("owner");
  const config = o("config");
  if (
    typeof r.seller_id !== "string" ||
    typeof r.state !== "string" ||
    typeof r.epoch !== "number" ||
    !seller ||
    !owner ||
    !config
  )
    return null;
  const addr = o("address");
  const bank = o("bank");
  return {
    seller_id: r.seller_id,
    state: r.state,
    epoch: r.epoch,
    attempts: typeof r.attempts === "number" ? r.attempts : 0,
    resubmit: r.resubmit === true,
    pa_account_id: id(r.pa_account_id),
    pa_stakeholder_id: id(r.pa_stakeholder_id),
    pa_product_id: id(r.pa_product_id),
    bank_account_id_sent: str(r.bank_account_id_sent),
    seller: {
      display_name: str(seller.display_name),
      legal_name: str(seller.legal_name),
      tax_segment: str(seller.tax_segment),
      gstin: str(seller.gstin),
    },
    owner: { email: str(owner.email), phone_e164: str(owner.phone_e164) },
    address:
      addr && addr.address && typeof addr.address === "object" && typeof addr.pincode === "string"
        ? { address: addr.address as Record<string, unknown>, pincode: addr.pincode }
        : null,
    bank:
      bank &&
      typeof bank.id === "string" &&
      typeof bank.holder === "string" &&
      typeof bank.ifsc === "string" &&
      typeof bank.last4 === "string"
        ? { id: bank.id, holder: bank.holder, ifsc: bank.ifsc, last4: bank.last4 }
        : null,
    pan_present: r.pan_present === true,
    config: {
      category: str(config.category),
      subcategory: str(config.subcategory),
      business_type: str(config.business_type),
    },
  };
}

function clip(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export interface AccountInputs {
  email: string;
  phone: string;
  legalName: string;
  contactName: string;
  referenceId: string;
  businessType: string;
  category: string;
  subcategory: string;
  street1: string;
  street2: string;
  city: string;
  stateName: string;
  pincode: string;
  pan: string;
  gstin: string | null;
}

/** Returns the inputs or the fixed reason code for the first thing that is missing. Runs BEFORE any provider call. */
export function accountInputs(ctx: LinkContext, pan: string): AccountInputs | { reason: string } {
  const email = usableEmail(ctx.owner.email);
  if (!email) return { reason: "email_missing" };
  const phone = nationalPhone(ctx.owner.phone_e164);
  if (!phone) return { reason: "phone_missing" };
  const legalName = clip(ctx.seller.legal_name ?? ctx.seller.display_name, 200);
  if (legalName.length < 2) return { reason: "name_missing" };
  const a = ctx.address;
  const street1 = clip(a?.address["line1"], 100);
  const city = clip(a?.address["city"], 60);
  const stateName = GST_STATE_NAMES[clip(a?.address["state_code"], 2)] ?? "";
  if (!a || street1.length < 3 || city.length < 2 || !stateName)
    return { reason: "address_missing" };
  const { category, subcategory, business_type: businessType } = ctx.config;
  if (!category || !subcategory || !businessType) return { reason: "profile_not_configured" };
  return {
    email,
    phone,
    legalName,
    contactName: legalName,
    referenceId: ctx.seller_id,
    businessType,
    category,
    subcategory,
    street1,
    street2: clip(a.address["line2"], 100),
    city,
    stateName,
    pincode: a.pincode,
    pan: pan.trim().toUpperCase(),
    gstin: ctx.seller.gstin,
  };
}

/** POST /v2/accounts. [UNVERIFIED] every key. */
export function buildAccountBody(i: AccountInputs): Record<string, unknown> {
  return {
    email: i.email,
    phone: i.phone,
    type: "route",
    reference_id: i.referenceId,
    legal_business_name: i.legalName,
    business_type: i.businessType,
    contact_name: i.contactName,
    profile: {
      category: i.category,
      subcategory: i.subcategory,
      addresses: {
        registered: {
          street1: i.street1,
          street2: i.street2 || i.street1,
          city: i.city,
          state: i.stateName,
          postal_code: i.pincode,
          country: "IN",
        },
      },
    },
    legal_info: { pan: i.pan, ...(i.gstin ? { gst: i.gstin } : {}) },
  };
}

/** POST /v2/accounts/{id}/stakeholders. [UNVERIFIED] (the owner of a sole proprietorship). */
export function buildStakeholderBody(i: AccountInputs): Record<string, unknown> {
  return {
    name: i.contactName,
    email: i.email,
    phone: { primary: i.phone },
    kyc: { pan: i.pan },
  };
}

/** POST /v2/accounts/{id}/products. [UNVERIFIED]. The terms flag is the platform's acceptance on the seller's behalf: the seller agreed to the
 * payment terms in onboarding consent; counsel confirms the wording before live ([VERIFY, counsel]). */
export function buildProductBody(): Record<string, unknown> {
  return { product_name: "route", tnc_accepted: true };
}

/** PATCH /v2/accounts/{id}/products/{pid}. [UNVERIFIED]. The account number is in memory for this one call only. */
export function buildBankBody(
  holder: string,
  account: string,
  ifsc: string,
): Record<string, unknown> {
  return {
    settlements: {
      account_number: account.trim(),
      ifsc_code: ifsc.trim().toUpperCase(),
      beneficiary_name: clip(holder, 120),
    },
    tnc_accepted: true,
  };
}

export type LinkState =
  "under_review" | "needs_clarification" | "activated" | "suspended" | "rejected";

/** Provider activation_status -> our state. [UNVERIFIED] value list. "requested" (just created) reads as under review. Unknown -> null (no change). */
export function mapActivation(status: unknown): LinkState | null {
  switch (status) {
    case "requested":
    case "under_review":
      return "under_review";
    case "needs_clarification":
      return "needs_clarification";
    case "activated":
      return "activated";
    case "suspended":
      return "suspended";
    case "rejected":
      return "rejected";
    default:
      return null;
  }
}

/** Field and reason CODES only (never provider text, never a url): [{field, code}]. The database cleans them again. [UNVERIFIED] key names. */
export function requirementsFrom(product: unknown): { field: string; code: string }[] {
  const list = (product as { requirements?: unknown } | null)?.requirements;
  if (!Array.isArray(list)) return [];
  const out: { field: string; code: string }[] = [];
  for (const x of list.slice(0, 20)) {
    const f = (x as { field_reference?: unknown })?.field_reference;
    const c = (x as { reason_code?: unknown })?.reason_code;
    if (typeof f === "string" && typeof c === "string") out.push({ field: f, code: c });
  }
  return out;
}

/** What an account POST refusal means for us, from the public error fields only. [UNVERIFIED] wording. */
export function classifyAccountRefusal(
  description: string | null,
): "email_conflict" | "duplicate_account" | "provider_refused" {
  const d = (description ?? "").toLowerCase();
  if (/email/.test(d) && /(already|exist|in use|registered|duplicate)/.test(d))
    return "email_conflict";
  if (/(reference|already|duplicate)/.test(d)) return "duplicate_account";
  return "provider_refused";
}
