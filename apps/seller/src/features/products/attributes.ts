import type { CategoryAttribute } from "./detail-schema";

/** What the form keeps per attribute code while the seller types: always a string ("true" / "false" for a yes/no). */
export type RawAttributes = Record<string, string>;

/** The form's starting values from what the server stored. Values of the wrong shape are shown empty, not guessed. */
export function rawFromStored(stored: Record<string, unknown>): RawAttributes {
  const raw: RawAttributes = {};
  for (const [code, v] of Object.entries(stored)) {
    if (typeof v === "string") raw[code] = v;
    else if (typeof v === "number" && Number.isFinite(v)) raw[code] = String(v);
    else if (typeof v === "boolean") raw[code] = v ? "true" : "false";
  }
  return raw;
}

export type AttributeErrors = Record<string, "required" | "invalid">;

/** Client-side mirror of the server check (migration 0069); the server stays the judge. */
export function validateAttributes(defs: CategoryAttribute[], raw: RawAttributes): AttributeErrors {
  const errors: AttributeErrors = {};
  for (const d of defs) {
    const v = (raw[d.code] ?? "").trim();
    if (v === "") {
      if (d.required) errors[d.code] = "required";
      continue;
    }
    if (d.type === "number" && !Number.isFinite(Number(v))) errors[d.code] = "invalid";
    else if (d.type === "text" && v.length > 200) errors[d.code] = "invalid";
    else if (d.type === "enum" && !(d.enum_values ?? []).includes(v)) errors[d.code] = "invalid";
    else if (d.type === "bool" && v !== "true" && v !== "false") errors[d.code] = "invalid";
  }
  return errors;
}

/**
 * The attributes object to save. It starts from what the server already stores, so a value the current category does not
 * define (for example after a category change, or `title_hi`) is kept, never dropped silently. A defined attribute left
 * empty is removed.
 */
export function buildAttributes(
  stored: Record<string, unknown>,
  defs: CategoryAttribute[],
  raw: RawAttributes,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...stored };
  for (const d of defs) {
    const v = (raw[d.code] ?? "").trim();
    if (v === "") delete out[d.code];
    else if (d.type === "number") out[d.code] = Number(v);
    else if (d.type === "bool") out[d.code] = v === "true";
    else out[d.code] = v;
  }
  return out;
}

/** Order-independent compare, to send a patch only when the attributes really changed. */
export function sameAttributes(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const norm = (o: Record<string, unknown>) =>
    JSON.stringify(
      Object.keys(o)
        .sort()
        .map((k) => [k, o[k]]),
    );
  return norm(a) === norm(b);
}

/** Stored values the category being edited does not define. They are kept; the form tells the seller. */
export function unusedStoredCodes(
  stored: Record<string, unknown>,
  defs: CategoryAttribute[],
): string[] {
  const known = new Set(defs.map((d) => d.code));
  return Object.keys(stored).filter((c) => !known.has(c));
}

/** The label a seller reads: the Hindi label when the app is in Hindi and one exists, otherwise the English label. */
export function attributeName(
  def: { label: string; label_hi?: string | null | undefined },
  locale: string,
): string {
  return locale === "hi" && def.label_hi ? def.label_hi : def.label;
}

/**
 * The word a seller reads for a choice of a dropdown attribute: the Hindi word when the app is in Hindi and the attribute has a Hindi list, otherwise
 * the choice itself. The STORED value is always the English choice; only the display changes.
 */
export function choiceName(
  def: { enum_values?: string[] | null | undefined; enum_values_hi?: string[] | null | undefined },
  choice: string,
  locale: string,
): string {
  if (locale !== "hi" || !def.enum_values || !def.enum_values_hi) return choice;
  const i = def.enum_values.indexOf(choice);
  return (i >= 0 ? def.enum_values_hi[i] : undefined) ?? choice;
}
