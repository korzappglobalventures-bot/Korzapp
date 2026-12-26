/**
 * The category attributes of a product (FSSAI number, net quantity, fabric, warranty...) as the product page shows them.
 * api.get_product_attributes (migration 0276) returns the labelled values; this file reads that answer and words it for the visitor.
 * Pure, no server-only code, so it can be unit tested. A row that is not in the documented shape is skipped, never thrown on: these
 * rows are an extra on the page and must not break it.
 */

export interface ProductAttribute {
  code: string;
  label: string;
  /** The Hindi label (migration 0277); null when staff set none, and then the English label is shown. */
  labelHi: string | null;
  value: string | number | boolean;
  /** The Hindi word of a dropdown choice (migration 0278); null when there is none, and then the stored choice is shown. */
  valueHi: string | null;
}

export function parseProductAttributes(data: unknown): ProductAttribute[] {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return [];
  const rows = (data as Record<string, unknown>)["attributes"];
  if (!Array.isArray(rows)) return [];
  const out: ProductAttribute[] = [];
  for (const raw of rows) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const r = raw as Record<string, unknown>;
    const code = r["code"];
    const label = r["label"];
    const labelHi =
      typeof r["label_hi"] === "string" && r["label_hi"].trim() !== ""
        ? r["label_hi"].trim()
        : null;
    const value = r["value"];
    const valueHi =
      typeof r["value_hi"] === "string" && r["value_hi"].trim() !== ""
        ? r["value_hi"].trim()
        : null;
    if (typeof code !== "string" || typeof label !== "string" || label.trim() === "") continue;
    if (typeof value === "string") {
      if (value.trim() === "") continue;
      out.push({ code, label, labelHi, valueHi, value: value.trim() });
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ code, label, labelHi, valueHi: null, value });
    } else if (typeof value === "boolean") {
      out.push({ code, label, labelHi, valueHi: null, value });
    }
  }
  return out;
}

/** Label and value as plain text: true and false in the visitor's language, numbers in the visitor's number format. */
export function attributeRows(
  attributes: readonly ProductAttribute[],
  words: { yes: string; no: string },
  locale: string,
): { code: string; label: string; value: string }[] {
  return attributes.map((a) => ({
    code: a.code,
    label: locale === "hi" && a.labelHi ? a.labelHi : a.label,
    value:
      typeof a.value === "boolean"
        ? a.value
          ? words.yes
          : words.no
        : typeof a.value === "number"
          ? new Intl.NumberFormat(locale).format(a.value)
          : locale === "hi" && a.valueHi
            ? a.valueHi
            : a.value,
  }));
}
