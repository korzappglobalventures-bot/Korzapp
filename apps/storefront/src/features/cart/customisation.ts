// Customisation fields on a product (migration 0079). Pure helpers shared by the product page (client checks before
// "Add to cart") and the add-to-cart Server Action (shape check only). The database is the authority: it re-validates every
// value against the live field definitions at add-to-cart, at checkout preview and at place_order.

export type CustomisationOption = { value: string; label: string; priceDeltaPaise: number };

export type CustomisationField = {
  code: string;
  label: string;
  type: "text" | "choice";
  required: boolean;
  /** Text fields: the longest value allowed. */
  maxLen: number | null;
  /** Text fields: added when the customer fills the field in. Choice fields carry their price on the options. */
  priceDeltaPaise: number;
  options: CustomisationOption[];
};

/** A chosen value as the cart and the order show it. */
export type CustomisationChoice = {
  code: string;
  label: string;
  valueLabel: string;
  priceDeltaPaise: number;
};

export type FieldProblem = "required" | "tooLong" | "invalidChoice";

export type CustomisationCheck = {
  /** First problem per field code; empty when the values can be sent. */
  problems: Record<string, FieldProblem>;
  /** Extra price in paise for the values given (only counts fields that are valid). */
  deltaPaise: number;
  /** Trimmed values for the filled-in fields only: what is sent to the server. */
  values: Record<string, string>;
};

/** Mirrors catalog.customisation_check: trim, empty = not filled in, required, max length, choice must be an option. */
export function checkCustomisation(
  fields: readonly CustomisationField[],
  input: Readonly<Record<string, string>>,
): CustomisationCheck {
  const problems: Record<string, FieldProblem> = {};
  const values: Record<string, string> = {};
  let deltaPaise = 0;
  for (const f of fields) {
    const v = (input[f.code] ?? "").trim();
    if (v === "") {
      if (f.required) problems[f.code] = "required";
      continue;
    }
    if (f.type === "text") {
      if ([...v].length > (f.maxLen ?? 0)) {
        problems[f.code] = "tooLong";
        continue;
      }
      deltaPaise += f.priceDeltaPaise;
    } else {
      const o = f.options.find((x) => x.value === v);
      if (!o) {
        problems[f.code] = "invalidChoice";
        continue;
      }
      deltaPaise += o.priceDeltaPaise;
    }
    values[f.code] = v;
  }
  return { problems, deltaPaise, values };
}

const CODE = /^[a-z][a-z0-9_]{0,29}$/;

/** Server Action input: a JSON object of code -> text, at most 10 keys and 500 characters each; otherwise null (invalid_input). */
export function parseCustomisationInput(raw: unknown): Record<string, string> | null {
  if (raw === null || raw === undefined || raw === "") return {};
  if (typeof raw !== "string" || raw.length > 6000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length > 10) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!CODE.test(k) || typeof v !== "string" || v.length > 500) return null;
    out[k] = v;
  }
  return out;
}

/** The server's snapshot object (code -> {label, value_label, price_delta_paise}) as an ordered list. */
export function parseChoices(raw: unknown): CustomisationChoice[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const out: CustomisationChoice[] = [];
  for (const [code, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const label = typeof o["label"] === "string" ? o["label"] : code;
    const valueLabel =
      typeof o["value_label"] === "string"
        ? o["value_label"]
        : typeof o["value"] === "string"
          ? o["value"]
          : "";
    const delta = typeof o["price_delta_paise"] === "number" ? o["price_delta_paise"] : 0;
    if (valueLabel !== "") out.push({ code, label, valueLabel, priceDeltaPaise: delta });
  }
  return out;
}
