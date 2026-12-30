import { csvField } from "./csv";
import { BARCODE_COLUMN, BASE_COLUMNS, BRAND_COLUMN } from "./model";

/**
 * Column matching for a sheet the seller made on their own. The importer only understands its own column names, so this layer
 * turns the seller's sheet into a sheet in OUR format (the same CSV text the rest of the importer reads) from three things the
 * seller confirms on screen: which of their columns is which field, a value to use for every product when they have no such
 * column, and which of our categories each of their category words means. All the real checks stay in `parseImport`.
 * Pure functions, no network.
 */

export const norm = (s: string): string =>
  s
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "")
    .trim();

/** The fields a seller can match to a column, in the order they are shown. `attribute:<code>` fields are added per category. */
export const MAP_FIELDS = [
  "title",
  "category",
  "selling_price",
  "mrp",
  "stock_qty",
  "hsn_code",
  "description",
  "brand",
  "barcode",
  "product_ref",
  "sku_code",
  "stock_type",
  "lead_time_days",
  "made_by_me",
  "origin_country",
] as const;
export type MapField = (typeof MAP_FIELDS)[number];

/** Words sellers use for each field (letters and digits only, lower case; Hindi and Hinglish too). A guess, always shown for the seller to fix. */
const SYNONYMS: Record<MapField, string[]> = {
  title: [
    "title",
    "name",
    "productname",
    "itemname",
    "product",
    "item",
    "producttitle",
    "नाम",
    "प्रोडक्टनाम",
    "आइटम",
  ],
  category: ["category", "categories", "type", "producttype", "group", "श्रेणी", "कैटेगरी"],
  selling_price: [
    "sellingprice",
    "saleprice",
    "price",
    "ourprice",
    "offerprice",
    "rate",
    "कीमत",
    "मूल्य",
    "भाव",
    "दाम",
  ],
  mrp: ["mrp", "maxprice", "maximumretailprice", "listprice", "originalprice", "mrpinr", "एमआरपी"],
  stock_qty: [
    "stockqty",
    "stock",
    "qty",
    "quantity",
    "available",
    "inventory",
    "onhand",
    "स्टॉक",
    "मात्रा",
  ],
  hsn_code: ["hsncode", "hsn", "hsnsac"],
  description: ["description", "details", "about", "desc", "विवरण", "जानकारी"],
  brand: ["brand", "brandname", "company", "ब्रांड"],
  barcode: ["barcode", "ean", "upc", "gtin"],
  product_ref: ["productref", "productid", "reference", "ref", "styleid", "parentid"],
  sku_code: ["skucode", "sku", "itemcode", "variantcode", "code"],
  stock_type: ["stocktype"],
  lead_time_days: ["leadtimedays", "leadtime", "daystomake", "preparationdays", "preptime"],
  made_by_me: ["madebyme", "handmade", "homemade", "madebyhand"],
  origin_country: ["origincountry", "countryoforigin", "country", "madein"],
};

/** One column per field at most. Exact word first, then a field word inside the column name (long words only, to avoid wild guesses). */
export function guessColumns(
  header: string[],
  attributes: { code: string; label: string; label_hi?: string | null | undefined }[] = [],
  /** Guess the category details only (the base fields are settled already and must not take a column again). */
  attributesOnly = false,
): Record<string, number | null> {
  const cols = header.map(norm);
  const used = new Set<number>();
  const out: Record<string, number | null> = {};
  const wanted: { field: string; words: string[] }[] = [
    ...(attributesOnly ? [] : MAP_FIELDS).map((f) => ({ field: f as string, words: SYNONYMS[f] })),
    ...attributes.map((a) => ({
      field: `attribute:${a.code}`,
      words: [norm(a.label), norm(a.code), a.label_hi ? norm(a.label_hi) : ""].filter(
        (w) => w !== "",
      ),
    })),
  ];
  for (const w of wanted) out[w.field] = null;
  for (const pass of [0, 1]) {
    for (const w of wanted) {
      if (out[w.field] !== null) continue;
      // the field's own words in order of preference, so "Selling price" beats "Price" when both are there
      let hit = -1;
      for (const word of w.words) {
        hit = cols.findIndex(
          (c, i) =>
            c !== "" &&
            !used.has(i) &&
            (pass === 0
              ? c === word
              : word.length >= 5 && (c.includes(word) || word.includes(c)) && c.length >= 4),
        );
        if (hit >= 0) break;
      }
      if (hit >= 0) {
        out[w.field] = hit;
        used.add(hit);
      }
    }
  }
  return out;
}

export interface CategoryOption {
  id: string;
  name: string;
  name_hi?: string | null | undefined;
  slug?: string | undefined;
}

/** For each word a seller used for a category: our category when exactly one fits by name (equal first, then one contains the other). */
export function guessCategories(
  values: string[],
  categories: CategoryOption[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of values) {
    const key = norm(v);
    if (key === "") continue;
    const names = (c: CategoryOption) =>
      [c.name, c.name_hi ?? "", c.slug ?? ""].map(norm).filter((n) => n !== "");
    const exact = categories.filter((c) => names(c).includes(key));
    if (exact.length === 1) {
      out[key] = exact[0]!.id;
      continue;
    }
    if (exact.length > 1) continue;
    const near =
      key.length >= 4
        ? categories.filter((c) =>
            names(c).some((n) => n.includes(key) || (n.length >= 4 && key.includes(n))),
          )
        : [];
    if (near.length === 1) out[key] = near[0]!.id;
  }
  return out;
}

/** The choices of a dropdown category detail, as the seller form knows them (English value stored, Hindi word for display). */
export interface EnumChoices {
  values: string[];
  hi?: string[] | null | undefined;
}

/**
 * Which of our choices a seller's word means: equal to a choice or its Hindi word (case, spacing and marks ignored), else the ONE choice
 * that starts with the word ("veg" is Vegetarian, not Non-vegetarian), else the ONE choice that contains a word of 4+ letters.
 * Null when nothing or more than one fits, so the seller decides.
 */
export function matchChoice(word: string, def: EnumChoices): string | null {
  const key = norm(word);
  if (key === "") return null;
  const names = def.values.map((v, i) =>
    [norm(v), def.hi?.[i] ? norm(def.hi[i]!) : ""].filter((n) => n !== ""),
  );
  const exact = def.values.filter((_, i) => names[i]!.includes(key));
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const starts = def.values.filter(
    (_, i) => key.length >= 3 && names[i]!.some((n) => n.startsWith(key)),
  );
  if (starts.length === 1) return starts[0]!;
  if (starts.length > 1) return null;
  const inside = def.values.filter(
    (_, i) => key.length >= 4 && names[i]!.some((n) => n.includes(key)),
  );
  return inside.length === 1 ? inside[0]! : null;
}

/** The choice for one cell: the seller's own pick for that word, else the automatic match, else the cell as written (the row check then reports it). */
export function choiceFor(
  word: string,
  def: EnumChoices | undefined,
  picks: Record<string, string> | undefined,
): string {
  if (!def) return word;
  const key = norm(word);
  const own = picks?.[key];
  if (own !== undefined && own !== "") return own;
  return matchChoice(word, def) ?? word;
}

export interface Mapping {
  /** Field (or `attribute:<code>`) to the index of the seller's column, or null when the sheet has no such column. */
  columns: Record<string, number | null>;
  /** A value for EVERY row, used for a field the seller has no column for. */
  defaults: Record<string, string>;
  /** Seller's category word (normalised) to the id of one of our categories. */
  categoryByValue: Record<string, string>;
  /** The category of every row when the sheet has no category column. */
  categoryAll: string;
  /** The sheet has no MRP column: use the selling price as the MRP. */
  mrpSameAsPrice: boolean;
  /** Per dropdown detail (`attribute:<code>`): the seller's word (normalised) to one of our choices, only where the seller picked it by hand. */
  valueByAttr: Record<string, Record<string, string>>;
}

export const DEFAULT_VALUES: Record<string, string> = {
  origin_country: "IN",
  made_by_me: "no",
  stock_type: "ready",
};

export function emptyMapping(): Mapping {
  return {
    columns: {},
    defaults: { ...DEFAULT_VALUES },
    categoryByValue: {},
    categoryAll: "",
    mrpSameAsPrice: false,
    valueByAttr: {},
  };
}

/** The first mapping to show: guessed columns, then the category words that clearly mean one of our categories. */
export function initialMapping(
  table: string[][],
  categories: CategoryOption[],
  attributes: { code: string; label: string; label_hi?: string | null | undefined }[] = [],
): Mapping {
  const header = (table[0] ?? []).map((h) => h.trim());
  const columns = guessColumns(header, attributes);
  const m: Mapping = { ...emptyMapping(), columns };
  const cat = columns["category"];
  if (cat !== null && cat !== undefined)
    m.categoryByValue = guessCategories(distinctValues(table, cat), categories);
  return m;
}

/** The different non-empty words in one column, in the order they first appear. */
export function distinctValues(table: string[][], col: number): string[] {
  const seen = new Map<string, string>();
  for (let r = 1; r < table.length; r++) {
    const v = (table[r]?.[col] ?? "").trim();
    if (v !== "" && !seen.has(norm(v))) seen.set(norm(v), v);
  }
  return [...seen.values()];
}

/** Money and counts as sellers type them: "₹1,200", "Rs. 99", "10 pcs" is NOT guessed (stays wrong so the row shows the problem). */
export function cleanNumber(v: string): string {
  return v
    .trim()
    .replace(/^(rs\.?|inr|₹)\s*/i, "")
    .replace(/,/g, "")
    .replace(/\.0+$/, "")
    .trim();
}

const NUMBER_FIELDS = new Set<string>(["selling_price", "mrp", "stock_qty", "lead_time_days"]);

/** What stops the seller from continuing, as codes shown on screen ("import.map.problem.<code>"). Empty when the matching is complete. */
export function mappingProblems(table: string[][], m: Mapping): string[] {
  const out: string[] = [];
  const has = (f: string) => m.columns[f] !== null && m.columns[f] !== undefined;
  const dflt = (f: string) => (m.defaults[f] ?? "").trim() !== "";
  if (!has("title")) out.push("title");
  if (!has("selling_price")) out.push("selling_price");
  if (!has("mrp") && !m.mrpSameAsPrice) out.push("mrp");
  if (!has("hsn_code") && !dflt("hsn_code")) out.push("hsn_code");
  if (!has("stock_qty") && !dflt("stock_qty")) out.push("stock_qty");
  if (!has("category")) {
    if (m.categoryAll === "") out.push("category");
  } else {
    const words = distinctValues(table, m.columns["category"] as number);
    if (words.length === 0 || words.some((w) => !m.categoryByValue[norm(w)]))
      out.push("categoryWords");
  }
  return out;
}

/** The sheet in OUR format, ready for `parseImport`. Row N here is row N of the seller's file, so messages point at the right row. */
export function buildMappedCsv(
  table: string[][],
  m: Mapping,
  attributeCodes: string[] = [],
  /** The attribute codes each category has. A detail is filled only for rows of a category that has it (a value for every row must not land on a category that does not know it). */
  allowed?: Map<string, Set<string>>,
  /** Put before the codes made for rows that have none (`F2-R5`), so two files imported together never make the same code. */
  autoPrefix = "",
  /** The choices of each dropdown detail by code: a word in the sheet is turned into the choice it means. */
  enums?: Map<string, EnumChoices>,
): { csv: string; lines: number[] } {
  const header = [
    ...BASE_COLUMNS,
    BRAND_COLUMN,
    BARCODE_COLUMN,
    ...attributeCodes.map((c) => `attribute:${c}`),
  ];
  const catCol = m.columns["category"];
  const rows: string[][] = [];
  const lines: number[] = [];
  for (let r = 1; r < table.length; r++) {
    const src = table[r] ?? [];
    // a row with nothing in it (spacing in the seller's sheet) is not a product
    if (src.every((c) => c.trim() === "")) continue;
    const cell = (field: string): string => {
      const col = m.columns[field];
      let v =
        col !== null && col !== undefined
          ? (src[col] ?? "").trim()
          : (m.defaults[field] ?? "").trim();
      if (NUMBER_FIELDS.has(field)) v = cleanNumber(v);
      return v;
    };
    const category =
      catCol !== null && catCol !== undefined
        ? (m.categoryByValue[norm(src[catCol] ?? "")] ?? "")
        : m.categoryAll;
    const selling = cell("selling_price");
    const out: Record<string, string> = {
      product_ref: cell("product_ref") || `${autoPrefix}R${r + 1}`,
      title: cell("title"),
      category,
      description: cell("description"),
      hsn_code: cell("hsn_code"),
      origin_country: cell("origin_country"),
      made_by_me: cell("made_by_me"),
      sku_code: cell("sku_code") || `${autoPrefix}S${r + 1}`,
      stock_type: cell("stock_type"),
      lead_time_days: cell("lead_time_days"),
      mrp:
        m.columns["mrp"] === null || m.columns["mrp"] === undefined
          ? m.mrpSameAsPrice
            ? selling
            : ""
          : cell("mrp"),
      selling_price: selling,
      stock_qty: cell("stock_qty"),
      brand: cell("brand"),
      barcode: cell("barcode"),
    };
    rows.push([
      ...header.slice(0, BASE_COLUMNS.length + 2).map((h) => out[h] ?? ""),
      ...attributeCodes.map((c) =>
        allowed && category !== "" && !allowed.get(category)?.has(c)
          ? ""
          : choiceFor(cell(`attribute:${c}`), enums?.get(c), m.valueByAttr[`attribute:${c}`]),
      ),
    ]);
    lines.push(r + 1);
  }
  const csv = [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n");
  return { csv, lines };
}

/** A sheet is remembered by its column names, so the next sheet with the same columns is matched at once. */
export const signature = (header: string[]): string => header.map(norm).join("|");

const STORE_KEY = "korza.import.mapping.v1";

interface Saved {
  /** Field to the column NAME (not the index), so a moved column still matches. */
  columns: Record<string, string | null>;
  defaults: Record<string, string>;
  categoryByValue: Record<string, string>;
  categoryAll: string;
  mrpSameAsPrice: boolean;
  valueByAttr?: Record<string, Record<string, string>>;
}

export function saveMapping(
  header: string[],
  m: Mapping,
  store: Pick<Storage, "getItem" | "setItem"> = localStorage,
): void {
  try {
    const all = JSON.parse(store.getItem(STORE_KEY) ?? "{}") as Record<string, Saved>;
    const columns: Record<string, string | null> = {};
    for (const [f, i] of Object.entries(m.columns))
      columns[f] = i === null || i === undefined ? null : (header[i] ?? null);
    all[signature(header)] = {
      columns,
      defaults: m.defaults,
      categoryByValue: m.categoryByValue,
      categoryAll: m.categoryAll,
      mrpSameAsPrice: m.mrpSameAsPrice,
      valueByAttr: m.valueByAttr,
    };
    // keep the last few sheets only
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 10))) delete all[k];
    store.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    // remembering is a help, never a requirement
  }
}

export function loadMapping(
  header: string[],
  store: Pick<Storage, "getItem"> = localStorage,
): Mapping | null {
  try {
    const all = JSON.parse(store.getItem(STORE_KEY) ?? "{}") as Record<string, Saved>;
    const s = all[signature(header)];
    if (!s) return null;
    const columns: Record<string, number | null> = {};
    for (const [f, name] of Object.entries(s.columns)) {
      const i = name === null ? -1 : header.findIndex((h) => h === name);
      columns[f] = i >= 0 ? i : null;
    }
    return {
      columns,
      defaults: { ...DEFAULT_VALUES, ...s.defaults },
      categoryByValue: s.categoryByValue ?? {},
      categoryAll: s.categoryAll ?? "",
      mrpSameAsPrice: Boolean(s.mrpSameAsPrice),
      valueByAttr: s.valueByAttr ?? {},
    };
  } catch {
    return null;
  }
}
