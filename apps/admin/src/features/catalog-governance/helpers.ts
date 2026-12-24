import type { AttributeType, Category, HistoryRow } from "./schema";

/** A flat, parent-before-children list for display; siblings keep the server's sort order. */
export function orderTree(categories: Category[]): Category[] {
  const byParent = new Map<string | null, Category[]>();
  const ids = new Set(categories.map((c) => c.id));
  for (const c of categories) {
    // a category whose parent is not in the list (a capped list) is shown at the top level
    const key = c.parent_id !== null && ids.has(c.parent_id) ? c.parent_id : null;
    byParent.set(key, [...(byParent.get(key) ?? []), c]);
  }
  const out: Category[] = [];
  const walk = (parent: string | null, guard: number) => {
    if (guard > 8) return;
    for (const c of byParent.get(parent) ?? []) {
      out.push(c);
      walk(c.id, guard + 1);
    }
  };
  walk(null, 0);
  return out;
}

/** 500 -> "5%", 1250 -> "12.5%" (basis points are stored, a percentage is shown). */
export function bpsToPercent(bps: number): string {
  const v = bps / 100;
  return `${Number.isInteger(v) ? v : v.toFixed(2).replace(/0$/, "")}%`;
}

/** "5" or "12.5" -> basis points, or null when it is not a number between 0 and 28. */
export function percentToBps(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps >= 0 && bps <= 2800 ? bps : null;
}

/** A date chosen in the form (yyyy-mm-dd) means the start of that day in India. */
export const startOfDayIst = (date: string): string => `${date}T00:00:00+05:30`;

/** One option per line or comma; blanks and repeats are dropped. */
export function parseEnumText(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(/[\n,]/)) {
    const v = part.trim();
    if (v !== "") seen.add(v);
  }
  return [...seen];
}

export type PreviewField = {
  code: string;
  label: string;
  required: boolean;
  kind: AttributeType;
  options: string[];
};
export function previewFields(
  attrs: {
    code: string;
    label: string;
    type: AttributeType;
    required: boolean;
    enum_values: string[] | null;
  }[],
): PreviewField[] {
  return [...attrs]
    .sort((a, b) => Number(b.required) - Number(a.required) || a.label.localeCompare(b.label))
    .map((a) => ({
      code: a.code,
      label: a.label,
      required: a.required,
      kind: a.type,
      options: a.enum_values ?? [],
    }));
}

/** The error key a screen shows for a server error code. */
export function errorKey(message: string): string {
  const known = [
    "forbidden",
    "not_found",
    "invalid_input",
    "slug_taken",
    "reason_required",
    "category_has_live_products",
    "category_has_active_children",
    "parent_cycle",
    "parent_inactive",
    "attribute_code_taken",
    "attribute_code_conflict",
    "attribute_in_use",
    "attribute_limit",
    "invalid_state",
    "maker_checker",
    "valid_from_passed",
    "overlaps_existing",
    "proposal_pending",
    "no_change",
  ];
  if (message === "not_authenticated") return "forbidden";
  if (known.includes(message)) return message;
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

/**
 * The changed fields of a history row, as "field: before -> after" pieces (no staff name is ever present).
 * `label` turns a field key into words for the screen and `value` may give a value its words (return undefined to
 * keep the default); the defaults keep the key and the plain value.
 */
export function changeLines(
  row: HistoryRow,
  label: (key: string) => string = (k) => k,
  value: (key: string, v: unknown) => string | undefined = () => undefined,
): string[] {
  const after = row.after ?? {};
  const before = row.before ?? {};
  const plain = (v: unknown) =>
    v === null || v === undefined ? "-" : Array.isArray(v) ? v.join(", ") || "-" : String(v);
  const show = (k: string) => (v: unknown) => value(k, v) ?? plain(v);
  return Object.keys(after)
    .filter((k) => k !== "impact" && k !== "category_id")
    .map((k) =>
      k in before
        ? `${label(k)}: ${show(k)(before[k])} -> ${show(k)(after[k])}`
        : `${label(k)}: ${show(k)(after[k])}`,
    );
}
