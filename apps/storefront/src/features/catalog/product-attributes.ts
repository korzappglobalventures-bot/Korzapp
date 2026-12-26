/**
 * The category attributes of a product (FSSAI number, net quantity, fabric, warranty...) as the product page shows them.
 * api.get_product_attributes (migration 0276) returns the labelled values; this file reads that answer and words it for the visitor.
 * Pure, no server-only code, so it can be unit tested. A row that is not in the documented shape is skipped, never thrown on: these
 * rows are an extra on the page and must not break it.
 */

export interface ProductAttribute {
  code: string;
  /** English only: catalog.attribute has no Hindi column. */
  label: string;
  value: string | number | boolean;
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
    const value = r["value"];
    if (typeof code !== "string" || typeof label !== "string" || label.trim() === "") continue;
    if (typeof value === "string") {
      if (value.trim() === "") continue;
      out.push({ code, label, value: value.trim() });
    } else if (typeof value === "number" && Number.isFinite(value)) {
      out.push({ code, label, value });
    } else if (typeof value === "boolean") {
      out.push({ code, label, value });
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
    label: a.label,
    value:
      typeof a.value === "boolean"
        ? a.value
          ? words.yes
          : words.no
        : typeof a.value === "number"
          ? new Intl.NumberFormat(locale).format(a.value)
          : a.value,
  }));
}
