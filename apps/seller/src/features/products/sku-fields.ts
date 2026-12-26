/**
 * Two groups of optional SKU fields the seller form had no input for, although the database and the storefront already use them:
 *  - the options a customer chooses between (catalog.sku.variant: size, colour, one more), shown on the product page picker;
 *  - the packed parcel's length, width and height (catalog.sku.dims_mm, millimetres; the form takes centimetres).
 * Pure functions, no network.
 */

/** The three option boxes on the form, in the order the product page shows them ("Red, M"). */
export const VARIANT_KEYS = ["size", "colour", "option"] as const;
export type VariantKey = (typeof VARIANT_KEYS)[number];
export type VariantInputs = Record<VariantKey, string>;

export const VARIANT_VALUE_MAX = 40;

export function variantInputsFrom(variant: Record<string, unknown> | undefined): VariantInputs {
  const pick = (key: VariantKey) => {
    const v = variant?.[key];
    return typeof v === "string" || typeof v === "number" ? String(v) : "";
  };
  return { size: pick("size"), colour: pick("colour"), option: pick("option") };
}

/**
 * The variant object to save: the three known keys from the boxes (an empty box removes its key), and every other key the
 * variant already had is kept untouched, so a variant made another way does not lose data when the seller saves.
 */
export function mergeVariant(
  existing: Record<string, unknown> | undefined,
  inputs: VariantInputs,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(existing ?? {})) {
    if (!(VARIANT_KEYS as readonly string[]).includes(key)) out[key] = value;
  }
  for (const key of VARIANT_KEYS) {
    const value = inputs[key].trim().replace(/\s+/g, " ").slice(0, VARIANT_VALUE_MAX);
    if (value !== "") out[key] = value;
  }
  return out;
}

export type DimsResult = { ok: true; mm: number[] | null } | { ok: false };

const DIM_MIN_CM = 0.1;
const DIM_MAX_CM = 1000;

function cmToMm(text: string): number | null {
  const n = Number(text.trim().replace(",", "."));
  if (!Number.isFinite(n) || n < DIM_MIN_CM || n > DIM_MAX_CM) return null;
  return Math.round(n * 10);
}

/** All three empty means "not given" (null); all three must be filled otherwise; each is 0.1 to 1000 cm. Result is [length, width, height] in mm. */
export function parseDimsCm(length: string, width: string, height: string): DimsResult {
  const parts = [length, width, height];
  const filled = parts.filter((p) => p.trim() !== "").length;
  if (filled === 0) return { ok: true, mm: null };
  if (filled !== 3) return { ok: false };
  const mm = parts.map(cmToMm);
  if (mm.some((v) => v === null)) return { ok: false };
  return { ok: true, mm: mm as number[] };
}

/** The saved millimetres as the three centimetre boxes ("12.5"). */
export function dimsInputsFrom(mm: readonly number[] | null | undefined): [string, string, string] {
  if (!mm || mm.length !== 3) return ["", "", ""];
  const cm = (v: number) => String(Math.round(v) / 10);
  return [cm(mm[0] ?? 0), cm(mm[1] ?? 0), cm(mm[2] ?? 0)];
}

/** The barcode a variant may carry (migration 0279): EAN-8 (8 digits), UPC-A (12), EAN-13 (13) or GTIN-14 (14). */
export const BARCODE_PATTERN = /^([0-9]{8}|[0-9]{12,14})$/;
