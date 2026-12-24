import type { Coupon } from "./schema";

/** "250" or "250.5" or "1,250.50" rupees to integer paise; null when it is not a plain amount with at most two decimals. */
export function rupeesToPaise(text: string): number | null {
  const s = text.replace(/[,\s]/g, "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s)) return null;
  const [whole = "0", frac = ""] = s.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

export const paiseToRupees = (paise: number | null): string =>
  paise === null ? "" : (paise / 100).toFixed(2).replace(/\.00$/, "");

/** "12.5" percent to basis points; null when outside 0.01 to 100 or with more than two decimals. */
export function percentToBps(text: string): number | null {
  const s = text.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bps = Math.round(Number(s) * 100);
  return bps >= 1 && bps <= 10000 ? bps : null;
}

export const bpsToPercent = (bps: number | null): string =>
  bps === null ? "" : (bps / 100).toFixed(2).replace(/\.?0+$/, "");

/** The shop works in IST: a datetime-local value becomes an ISO instant with the +05:30 offset. */
export const istToIso = (local: string): string | null =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ? `${local}:00+05:30` : null;

export function isoToIst(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 330 * 60_000);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16);
}

export type FormValues = {
  code: string;
  title: string;
  kind: "percent" | "flat";
  value: string;
  maxDiscount: string;
  minOrder: string;
  budget: string;
  perUser: string;
  firstOrder: boolean;
  autoApply: boolean;
  validFrom: string;
  validTo: string;
  /** Where the coupon applies: the whole shop, or only the chosen categories and products (migration 0163). */
  scope: "all" | "some";
  categoryIds: string[];
  productIds: string[];
};

/** The server keeps at most this many categories and this many products on one coupon (migration 0163). */
export const SCOPE_MAX = 50;

export const emptyForm = (): FormValues => ({
  code: "",
  title: "",
  kind: "percent",
  value: "",
  maxDiscount: "",
  minOrder: "",
  budget: "",
  perUser: "1",
  firstOrder: false,
  autoApply: false,
  validFrom: "",
  validTo: "",
  scope: "all",
  categoryIds: [],
  productIds: [],
});

export const toForm = (c: Coupon): FormValues => ({
  code: c.code,
  title: c.title ?? "",
  kind: c.kind,
  value: c.kind === "percent" ? bpsToPercent(c.value_bps) : paiseToRupees(c.value_paise),
  maxDiscount: paiseToRupees(c.max_discount_paise),
  minOrder: c.min_order_paise ? paiseToRupees(c.min_order_paise) : "",
  budget: paiseToRupees(c.budget_paise),
  perUser: c.per_user_limit === null ? "" : String(c.per_user_limit),
  firstOrder: c.first_order_only,
  autoApply: c.auto_apply,
  validFrom: isoToIst(c.valid_from),
  validTo: isoToIst(c.valid_to),
  scope: c.category_ids.length + c.product_ids.length > 0 ? "some" : "all",
  categoryIds: c.category_ids,
  productIds: c.product_ids,
});

export type FieldKey =
  | "code"
  | "value"
  | "maxDiscount"
  | "minOrder"
  | "budget"
  | "perUser"
  | "validFrom"
  | "validTo"
  | "scope";

/** The input of api.seller_coupon_save, or the fields to point at. Keys are sent only when they carry a value, so a draft can be saved half done. */
export function buildInput(
  f: FormValues,
  creating: boolean,
): { ok: true; input: Record<string, unknown> } | { ok: false; bad: FieldKey[] } {
  const bad: FieldKey[] = [];
  const input: Record<string, unknown> = { kind: f.kind, title: f.title.trim() || null };
  const code = f.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(code)) bad.push("code");
  input.code = code;
  if (f.kind === "percent") {
    const bps = percentToBps(f.value);
    if (bps === null) bad.push("value");
    input.value_bps = bps;
    input.value_paise = null;
    if (f.maxDiscount.trim() === "") input.max_discount_paise = null;
    else {
      const p = rupeesToPaise(f.maxDiscount);
      if (p === null || p <= 0) bad.push("maxDiscount");
      input.max_discount_paise = p;
    }
  } else {
    const p = rupeesToPaise(f.value);
    if (p === null || p <= 0) bad.push("value");
    input.value_paise = p;
    input.value_bps = null;
  }
  const min = f.minOrder.trim() === "" ? 0 : rupeesToPaise(f.minOrder);
  if (min === null) bad.push("minOrder");
  input.min_order_paise = min;
  if (f.budget.trim() === "") input.budget_paise = null;
  else {
    const p = rupeesToPaise(f.budget);
    if (p === null || p <= 0) bad.push("budget");
    input.budget_paise = p;
  }
  if (f.perUser.trim() === "") input.per_user_limit = null;
  else {
    const n = Number(f.perUser);
    if (!/^\d{1,4}$/.test(f.perUser.trim()) || n < 1 || n > 1000) bad.push("perUser");
    input.per_user_limit = n;
  }
  input.first_order_only = f.firstOrder;
  input.auto_apply = f.autoApply;
  if (f.validFrom !== "") {
    const iso = istToIso(f.validFrom);
    if (iso === null) bad.push("validFrom");
    input.valid_from = iso;
  } else if (!creating) bad.push("validFrom");
  if (f.validTo !== "") {
    const iso = istToIso(f.validTo);
    if (iso === null) bad.push("validTo");
    input.valid_to = iso;
  }
  if (f.validFrom !== "" && f.validTo !== "" && f.validTo <= f.validFrom) bad.push("validTo");
  // Whole shop sends empty lists, so switching back from "some" clears a saved choice.
  if (f.scope === "all") {
    input.category_ids = [];
    input.product_ids = [];
  } else {
    if (
      f.categoryIds.length + f.productIds.length === 0 ||
      f.categoryIds.length > SCOPE_MAX ||
      f.productIds.length > SCOPE_MAX
    )
      bad.push("scope");
    input.category_ids = f.categoryIds;
    input.product_ids = f.productIds;
  }
  return bad.length ? { ok: false, bad } : { ok: true, input };
}

export type CouponErrorKey =
  | "network"
  | "forbidden"
  | "notFound"
  | "invalidInput"
  | "invalidCode"
  | "codeTaken"
  | "versionConflict"
  | "invalidState"
  | "notComplete"
  | "overLimit"
  | "heldByStaff"
  | "tooMany"
  | "selectShop"
  | "unknown";

/** Maps a server code to a message key. Raw server text is never shown. */
export function mapCouponError(err: unknown): CouponErrorKey {
  const m = err instanceof Error ? err.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "not_found":
      return "notFound";
    case "invalid_input":
      return "invalidInput";
    case "invalid_code":
      return "invalidCode";
    case "code_taken":
      return "codeTaken";
    case "version_conflict":
      return "versionConflict";
    case "invalid_state":
      return "invalidState";
    case "not_complete":
      return "notComplete";
    case "over_limit":
      return "overLimit";
    case "held_by_staff":
      return "heldByStaff";
    case "too_many_coupons":
      return "tooMany";
    case "seller_selection_required":
      return "selectShop";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}

/** Which buttons a coupon offers (UX only; the server checks every call and the version). */
export function actionsFor(c: Coupon) {
  const lapsed = c.state === "expired";
  return {
    edit: c.status === "draft",
    submit: c.status === "draft",
    remove: c.status === "draft",
    withdraw: c.status === "pending_approval",
    pause: c.status === "active" && !lapsed,
    resume: c.status === "paused" && !c.held_by_staff,
    end: (c.status === "active" || c.status === "paused") && !lapsed,
    duplicate: true,
  };
}
