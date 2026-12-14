import { rupeesToPaise } from "./errors";

/** Bounds enforced by the server (migration 0083; the limits are config rows `[TBD]`, these are the built-in defaults). The server stays the judge. */
export const CUSTOMISATION_LIMITS = {
  maxLen: 200,
  maxOptions: 20,
  maxFields: 5,
  maxDeltaPaise: 500_000,
} as const;

export interface OptionDraft {
  label: string;
  price: string; // rupees, "" = no extra charge
}

export interface FieldDraft {
  label: string;
  type: "text" | "choice";
  required: boolean;
  maxLen: string;
  price: string; // text fields: extra charge in rupees when the customer fills it in
  options: OptionDraft[];
}

export type FieldDraftError =
  "label" | "maxLen" | "price" | "optionsCount" | "optionLabel" | "optionDuplicate" | "optionPrice";

/** A stable key for the field: lowercase ASCII from the label, else field_N. Never reused within a product. */
export function makeFieldCode(label: string, existing: readonly string[]): string {
  const base =
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) || "field";
  const start = /^[a-z]/.test(base) ? base : `f_${base}`;
  if (!existing.includes(start)) return start;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${start}_${n}`;
    if (!existing.includes(candidate)) return candidate;
  }
  return `${start}_${existing.length + 1}`;
}

function priceToPaise(input: string): number | null {
  if (input.trim() === "") return 0;
  const paise = rupeesToPaise(input);
  return paise !== null && paise <= CUSTOMISATION_LIMITS.maxDeltaPaise ? paise : null;
}

/** Checks the draft the way the server will and builds the RPC payload; the first problem is returned instead. */
export function buildFieldPayload(
  draft: FieldDraft,
  code: string,
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: FieldDraftError } {
  const label = draft.label.trim();
  if (label.length < 1 || label.length > 80) return { ok: false, error: "label" };
  const base = { code, label, type: draft.type, required: draft.required };
  if (draft.type === "text") {
    const n = Number(draft.maxLen);
    if (!/^\d{1,4}$/.test(draft.maxLen.trim()) || n < 1 || n > CUSTOMISATION_LIMITS.maxLen)
      return { ok: false, error: "maxLen" };
    const delta = priceToPaise(draft.price);
    if (delta === null) return { ok: false, error: "price" };
    return { ok: true, payload: { ...base, max_len: n, price_delta_paise: delta, options: null } };
  }
  const rows = draft.options.filter((o) => o.label.trim() !== "" || o.price.trim() !== "");
  if (rows.length < 1 || rows.length > CUSTOMISATION_LIMITS.maxOptions)
    return { ok: false, error: "optionsCount" };
  const seen = new Set<string>();
  const options: { value: string; label: string; price_delta_paise: number }[] = [];
  for (const o of rows) {
    const text = o.label.trim();
    if (text.length < 1 || text.length > 60) return { ok: false, error: "optionLabel" };
    if (seen.has(text.toLowerCase())) return { ok: false, error: "optionDuplicate" };
    seen.add(text.toLowerCase());
    const delta = priceToPaise(o.price);
    if (delta === null) return { ok: false, error: "optionPrice" };
    options.push({ value: text, label: text, price_delta_paise: delta });
  }
  return { ok: true, payload: { ...base, options, price_delta_paise: 0, max_len: null } };
}
