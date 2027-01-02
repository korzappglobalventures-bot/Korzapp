import type { CategoryAttribute } from "../detail-schema";
import { rupeesToPaise } from "../errors";
import { BARCODE_PATTERN } from "../sku-fields";
import { csvField, parseCsv } from "./csv";

/** The columns of the import sheet. `attribute:<code>` columns are added for the category attributes (migration 0072). */
export const BASE_COLUMNS = [
  "product_ref",
  "title",
  "category",
  "description",
  "hsn_code",
  "origin_country",
  "made_by_me",
  "sku_code",
  "stock_type",
  "lead_time_days",
  "mrp",
  "selling_price",
  "stock_qty",
] as const;
export type BaseColumn = (typeof BASE_COLUMNS)[number];
/** Optional column: an older sheet without it still imports. The value is a brand the shop may pick (its own, a platform or a verified one). */
export const BRAND_COLUMN = "brand";
/** Optional column (migration 0279): the barcode of the variant, 8 digits or 12 to 14. An older sheet without it still imports. */
export const BARCODE_COLUMN = "barcode";

export interface BrandRef {
  id: string;
  name: string;
}

export const MAX_ROWS = 500;
/** The longest description the server accepts (migrations 0057, 0177). */
export const DESCRIPTION_MAX = 5000;
export const MAX_FILE_BYTES = 512 * 1024;
export const STOCK_TYPES = ["ready", "one_of_a_kind", "made_to_order"] as const;

export interface CategoryRef {
  id: string;
  name: string;
  slug?: string;
}

/** Error codes shown by the screen ("import.errors.<code>"). `param` fills the sentence. */
export type RowError = { code: string; param?: string };

export interface ImportRow {
  /** 1-based line in the file (the header is line 1). */
  line: number;
  /** The file this row came from, set only when several files are imported together. */
  source?: string | undefined;
  ref: string;
  title: string;
  categoryId: string | null;
  brandId: string | null;
  barcode: string | null;
  description: string | null;
  hsn: string;
  origin: string;
  maker: boolean;
  skuCode: string;
  stockType: (typeof STOCK_TYPES)[number] | null;
  leadDays: number | null;
  mrpPaise: number | null;
  sellingPaise: number | null;
  stockQty: number | null;
  attributes: Record<string, unknown>;
  /**
   * Cells of columns that are not ours and have no `attribute:` prefix (a seller who headed a column "Net quantity"). They are used only when
   * the header matches the code or the label of a detail of the category; otherwise they are ignored, never an error.
   */
  loose?: Record<string, unknown>;
  errors: RowError[];
}

/** `attribute:<code>` in any case, with spaces around the colon. Returns the code as written, or null when the header is not such a column. */
export function attributeHeaderCode(h: string): string | null {
  const m = /^attribute\s*:\s*(.+)$/i.exec(h.trim());
  return m ? m[1]!.trim() : null;
}

/**
 * The sample file: a header, one product with two variants, and one made-to-order product. Plain text, no data of any seller.
 * The sample rows use the seller's own first category, so the sheet it downloads is always one it can re-upload without a
 * "category not found" error, whatever categories this catalog actually has.
 */
export function buildTemplate(
  categories: CategoryRef[],
  attributeCodes: string[] = [],
  /** One example value per attribute code (same order); a missing one leaves the cell blank. */
  attributeExamples: string[] = [],
): string {
  const category = categories[0]?.name ?? "";
  const header = [
    ...BASE_COLUMNS,
    BRAND_COLUMN,
    BARCODE_COLUMN,
    ...attributeCodes.map((c) => `attribute:${c}`),
  ];
  const rows: string[][] = [
    [
      "P1",
      "Blue clay pot",
      category,
      "Hand made clay pot",
      "6912",
      "IN",
      "yes",
      "POT-S",
      "ready",
      "",
      "1000",
      "799",
      "10",
    ],
    [
      "P1",
      "Blue clay pot",
      category,
      "Hand made clay pot",
      "6912",
      "IN",
      "yes",
      "POT-L",
      "ready",
      "",
      "1500",
      "1199",
      "4",
    ],
    [
      "P2",
      "Painted lamp",
      category,
      "",
      "6913",
      "IN",
      "yes",
      "LAMP-1",
      "made_to_order",
      "7",
      "2500",
      "2200",
      "0",
    ],
  ];
  return [
    header,
    ...rows.map((r) => [...r, "", "", ...attributeCodes.map((_, i) => attributeExamples[i] ?? "")]),
  ]
    .map((r) => r.map(csvField).join(","))
    .join("\r\n");
}

/**
 * An example cell for one category attribute, so the downloaded sheet is a file the seller can re-upload as it is
 * (typed the way applyAttributes reads it): the first choice, a number, "yes", or a short text.
 */
export function attributeExample(d: Pick<CategoryAttribute, "type" | "enum_values">): string {
  if (d.type === "enum") return d.enum_values?.[0] ?? "";
  if (d.type === "number") return "1";
  if (d.type === "bool") return "yes";
  return "Example";
}

/** The sheet of ONE category: the base columns plus that category's attribute columns, with example rows in that category. */
export function buildCategoryTemplate(
  category: CategoryRef,
  attributes: CategoryAttribute[],
): string {
  return buildTemplate(
    [category],
    attributes.map((a) => a.code),
    attributes.map(attributeExample),
  );
}

/** How many categories the sample sheet looks at when it looks for one that needs no extra details. */
export const SAMPLE_CATEGORY_TRIES = 12;

/**
 * The generic sample sheet. Its rows must be a file the seller can upload again as it is, so it uses the first category whose products need no required
 * detail (a bare row is valid there). Since categories have required details (net quantity, shelf life, diet ...) the first category is often not such
 * a one; when none of the first few is, the sheet of the first category is used, with its columns and example values filled (always valid).
 * `attributes[i]` holds the details of `categories[i]`, or null when they could not be read.
 */
export function buildSampleSheet(
  categories: CategoryRef[],
  attributes: (CategoryAttribute[] | null)[],
): string {
  const plain = attributes.findIndex((a) => a !== null && !a.some((x) => x.required));
  if (plain >= 0) return buildTemplate([categories[plain]!]);
  return buildCategoryTemplate(categories[0]!, attributes[0] ?? []);
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

function resolveCategory(
  value: string,
  categories: CategoryRef[],
): { id: string | null; error?: RowError } {
  const v = norm(value);
  if (v === "") return { id: null, error: { code: "categoryMissing" } };
  const hits = categories.filter(
    (c) => norm(c.name) === v || (c.slug && norm(c.slug) === v) || c.id === value.trim(),
  );
  if (hits.length === 1) return { id: hits[0]!.id };
  return {
    id: null,
    error: {
      code: hits.length === 0 ? "categoryUnknown" : "categoryAmbiguous",
      param: value.trim(),
    },
  };
}

/** An empty cell is no brand. A name must be one the shop may pick; `null` means the list has not loaded, so a filled cell cannot be checked. */
function resolveBrand(
  value: string,
  brands: BrandRef[] | null,
): { id: string | null; error?: RowError } {
  const v = norm(value);
  if (v === "") return { id: null };
  if (brands === null) return { id: null, error: { code: "brandsNotLoaded" } };
  const hit = brands.find((b) => norm(b.name) === v);
  return hit ? { id: hit.id } : { id: null, error: { code: "brandUnknown", param: value.trim() } };
}

export interface Parsed {
  /** Problems with the whole file (missing columns, too many rows). When set there are no rows. */
  fileError: RowError | null;
  rows: ImportRow[];
  /** Attribute codes found in the header. */
  attributeCodes: string[];
}

/** Reads the sheet and checks every value that needs no server call. Attribute VALUES are checked later against the category attributes. */
export function parseImport(
  text: string,
  categories: CategoryRef[],
  brands: BrandRef[] | null = [],
  /** The line of the seller's own file for each data row, when the sheet was rebuilt from matched columns (blank rows were left out). */
  lineOf?: number[],
): Parsed {
  const table = parseCsv(text);
  if (table.length === 0) return { fileError: { code: "empty" }, rows: [], attributeCodes: [] };
  const header = table[0]!.map((h) => h.trim());
  const missing = BASE_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length > 0)
    return {
      fileError: { code: "missingColumns", param: missing.join(", ") },
      rows: [],
      attributeCodes: [],
    };
  if (table.length - 1 > MAX_ROWS)
    return {
      fileError: { code: "tooManyRows", param: String(MAX_ROWS) },
      rows: [],
      attributeCodes: [],
    };
  const idx = (c: string) => header.indexOf(c);
  // columns are found by position, so a header written "Attribute: Net_Quantity" works; the code is matched to the category's details later
  const attributeCols: { code: string; at: number }[] = [];
  const looseCols: { name: string; at: number }[] = [];
  const KNOWN = new Set<string>([...BASE_COLUMNS, BRAND_COLUMN, BARCODE_COLUMN]);
  header.forEach((h, at) => {
    const code = attributeHeaderCode(h);
    if (code !== null && code !== "") attributeCols.push({ code, at });
    else if (h !== "" && !KNOWN.has(h)) looseCols.push({ name: h, at });
  });
  const attributeCodes = attributeCols.map((c) => c.code);
  const seenSku = new Map<string, number>();
  const rows: ImportRow[] = [];
  for (let n = 1; n < table.length; n++) {
    const cells = table[n]!;
    const get = (c: BaseColumn | typeof BRAND_COLUMN | typeof BARCODE_COLUMN) =>
      (cells[idx(c)] ?? "").trim();
    const errors: RowError[] = [];
    const title = get("title");
    if (title.length < 3 || title.length > 200) errors.push({ code: "title" });
    const cat = resolveCategory(get("category"), categories);
    if (cat.error) errors.push(cat.error);
    const brand = idx(BRAND_COLUMN) < 0 ? { id: null } : resolveBrand(get(BRAND_COLUMN), brands);
    if ("error" in brand && brand.error) errors.push(brand.error);
    const barcodeCell = idx(BARCODE_COLUMN) < 0 ? "" : get(BARCODE_COLUMN);
    if (barcodeCell !== "" && !BARCODE_PATTERN.test(barcodeCell)) errors.push({ code: "barcode" });
    if (get("description").length > DESCRIPTION_MAX)
      errors.push({ code: "description", param: String(DESCRIPTION_MAX) });
    const hsn = get("hsn_code");
    if (!/^[0-9]{4,8}$/.test(hsn)) errors.push({ code: "hsn" });
    const origin = (get("origin_country") || "IN").toUpperCase();
    if (!/^[A-Z]{2}$/.test(origin)) errors.push({ code: "origin" });
    const makerRaw = norm(get("made_by_me"));
    if (!["", "yes", "no", "true", "false", "y", "n", "1", "0"].includes(makerRaw))
      errors.push({ code: "maker" });
    const ref = get("product_ref");
    if (ref === "" || ref.length > 40) errors.push({ code: "ref" });
    const skuCode = get("sku_code");
    if (!/^[A-Za-z0-9._ -]{1,40}$/.test(skuCode)) errors.push({ code: "sku" });
    else {
      const key = skuCode.toLowerCase();
      const first = seenSku.get(key);
      if (first !== undefined) errors.push({ code: "skuDuplicate", param: String(first) });
      else seenSku.set(key, lineOf?.[n - 1] ?? n + 1);
    }
    const st = get("stock_type") as (typeof STOCK_TYPES)[number];
    const stockType = (STOCK_TYPES as readonly string[]).includes(st) ? st : null;
    if (!stockType) errors.push({ code: "stockType" });
    const leadRaw = get("lead_time_days");
    const leadDays = leadRaw === "" ? null : Number(leadRaw);
    if (
      stockType === "made_to_order" &&
      (leadDays === null || !Number.isInteger(leadDays) || leadDays < 1 || leadDays > 21)
    )
      errors.push({ code: "leadTime" });
    const mrpPaise = rupeesToPaise(get("mrp"));
    if (mrpPaise === null || mrpPaise < 1) errors.push({ code: "mrp" });
    const sellingPaise = rupeesToPaise(get("selling_price"));
    if (sellingPaise === null || sellingPaise < 1) errors.push({ code: "selling" });
    else if (mrpPaise !== null && sellingPaise > mrpPaise) errors.push({ code: "sellingAboveMrp" });
    const qtyRaw = get("stock_qty");
    const stockQty = qtyRaw === "" ? null : Number(qtyRaw);
    if (stockQty === null || !Number.isInteger(stockQty) || stockQty < 0 || stockQty > 1_000_000)
      errors.push({ code: "stockQty" });
    else if (stockType === "made_to_order" && stockQty > 0)
      errors.push({ code: "stockMadeToOrder" });
    else if (stockType === "one_of_a_kind" && stockQty > 1)
      errors.push({ code: "stockOneOfAKind" });
    const attributes: Record<string, unknown> = {};
    for (const c of attributeCols) {
      const v = (cells[c.at] ?? "").trim();
      if (v !== "" && attributes[c.code] === undefined) attributes[c.code] = v;
    }
    const loose: Record<string, unknown> = {};
    for (const c of looseCols) {
      const v = (cells[c.at] ?? "").trim();
      if (v !== "") loose[c.name] = v;
    }
    rows.push({
      line: lineOf?.[n - 1] ?? n + 1,
      ref,
      title,
      categoryId: cat.id,
      brandId: brand.id,
      barcode: barcodeCell === "" ? null : barcodeCell,
      description: get("description") || null,
      hsn,
      origin,
      maker: ["yes", "true", "y", "1"].includes(makerRaw),
      skuCode,
      stockType,
      leadDays: Number.isFinite(leadDays) ? leadDays : null,
      mrpPaise,
      sellingPaise,
      stockQty: Number.isFinite(stockQty) ? stockQty : null,
      attributes,
      loose,
      errors,
    });
  }
  // rows of one product must agree on the product-level fields
  const first = new Map<string, ImportRow>();
  // a barcode appears once in a product (the server refuses a second variant with the same one)
  const seenBarcode = new Map<string, number>();
  for (const r of rows) {
    if (r.barcode !== null && r.ref !== "") {
      const key = `${r.ref}|${r.barcode}`;
      const at = seenBarcode.get(key);
      if (at !== undefined) r.errors.push({ code: "barcodeDuplicate", param: String(at) });
      else seenBarcode.set(key, r.line);
    }
    const f = first.get(r.ref);
    if (!f) {
      first.set(r.ref, r);
      continue;
    }
    if (
      r.ref !== "" &&
      (f.title !== r.title ||
        f.categoryId !== r.categoryId ||
        f.brandId !== r.brandId ||
        f.hsn !== r.hsn)
    )
      r.errors.push({ code: "productMismatch", param: String(f.line) });
  }
  return { fileError: null, rows, attributeCodes };
}

/**
 * Checks the attribute values of each row against the attributes of its category (typed values, enum choices, required ones). A value is typed the same
 * way the product form types it (number, yes/no, text, choice), so what passes here passes the server.
 */
export function applyAttributes(
  rows: ImportRow[],
  byCategory: Map<string, CategoryAttribute[]>,
): void {
  // 1. Name the cells by the real code: a header in another case, the label or the Hindi label finds its detail.
  const unknown = new Map<ImportRow, string[]>();
  for (const r of rows) {
    if (!r.categoryId) continue;
    const defs = byCategory.get(r.categoryId) ?? [];
    const alias = new Map<string, string>();
    for (const d of defs)
      for (const w of [d.code, d.label, d.label_hi])
        if (w && !alias.has(norm(w))) alias.set(norm(w), d.code);
    const named: Record<string, unknown> = {};
    const bad: string[] = [];
    for (const [k, v] of Object.entries(r.attributes)) {
      const code = alias.get(norm(k)) ?? alias.get(norm(k.replace(/_/g, " ")));
      if (code === undefined) bad.push(k);
      else if (named[code] === undefined) named[code] = v;
    }
    for (const [k, v] of Object.entries(r.loose ?? {})) {
      const code = alias.get(norm(k)) ?? alias.get(norm(k.replace(/_/g, " ")));
      if (code !== undefined && named[code] === undefined) named[code] = v;
    }
    r.attributes = named;
    unknown.set(r, bad);
  }
  // 2. The details belong to the PRODUCT, so the variant rows of one product share them: a cell filled on one row fills the blank ones
  // (a seller who types them once on the first row must not see "missing" on the second).
  const shared = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    if (!r.categoryId || r.ref === "") continue;
    const key = `${r.ref}|${r.categoryId}`;
    const acc = shared.get(key) ?? {};
    for (const [k, v] of Object.entries(r.attributes)) if (acc[k] === undefined) acc[k] = v;
    shared.set(key, acc);
  }
  for (const r of rows) {
    if (!r.categoryId || r.ref === "") continue;
    const acc = shared.get(`${r.ref}|${r.categoryId}`)!;
    r.attributes = { ...acc, ...r.attributes };
  }
  for (const r of rows) {
    if (!r.categoryId) continue;
    const defs = byCategory.get(r.categoryId) ?? [];
    const out: Record<string, unknown> = {};
    for (const d of defs) {
      const raw = r.attributes[d.code];
      if (raw === undefined) {
        if (d.required) r.errors.push({ code: "attributeRequired", param: d.code });
        continue;
      }
      const v = String(raw);
      if (d.type === "number") {
        if (!Number.isFinite(Number(v))) r.errors.push({ code: "attributeInvalid", param: d.code });
        else out[d.code] = Number(v);
      } else if (d.type === "bool") {
        const b = norm(v);
        if (["yes", "true", "y", "1"].includes(b)) out[d.code] = true;
        else if (["no", "false", "n", "0"].includes(b)) out[d.code] = false;
        else r.errors.push({ code: "attributeInvalid", param: d.code });
      } else if (d.type === "enum") {
        const list = d.enum_values ?? [];
        // the stored value is the English choice; its Hindi word (same position) is accepted too
        let at = list.findIndex((o) => norm(o) === norm(v));
        if (at < 0) at = (d.enum_values_hi ?? []).findIndex((o) => norm(o) === norm(v));
        if (at < 0 || list[at] === undefined)
          r.errors.push({ code: "attributeInvalid", param: d.code });
        else out[d.code] = list[at];
      } else if (v.length > 200) r.errors.push({ code: "attributeInvalid", param: d.code });
      else out[d.code] = v;
    }
    for (const code of unknown.get(r) ?? [])
      r.errors.push({ code: "attributeUnknown", param: code });
    r.attributes = out;
  }
}

/** Rows grouped by product, in file order. A product is importable when its first row is valid; each variant row stands or falls by itself. */
export function groupProducts(rows: ImportRow[]): { ref: string; rows: ImportRow[] }[] {
  const map = new Map<string, ImportRow[]>();
  for (const r of rows) map.set(r.ref, [...(map.get(r.ref) ?? []), r]);
  return [...map.entries()].map(([ref, rs]) => ({ ref, rows: rs }));
}

export const isValid = (r: ImportRow) => r.errors.length === 0;
