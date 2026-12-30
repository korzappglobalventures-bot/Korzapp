import { csvField, parseCsv } from "./csv";
import { BARCODE_COLUMN, BASE_COLUMNS, BRAND_COLUMN } from "./model";

/**
 * Several sheets imported together. Each file is first brought into OUR format on its own (a file in the seller's own format goes through the
 * column matching), then the files are put one under the other into ONE sheet, so the real checks run once over everything: a variant code used
 * twice, two rows of one product that disagree, the 500 rows limit, the names already in the shop. Pure functions, no network.
 */

export interface SheetPart {
  name: string;
  /** The sheet in our format. */
  csv: string;
  /** The line of the seller's own file for each data row, when the sheet was rebuilt from matched columns. */
  lines?: number[] | undefined;
}

export interface Merged {
  csv: string;
  /** The line in its own file for each data row, or undefined when there is one file in our format (lines follow the sheet itself). */
  lines: number[] | undefined;
  /** The file each data row came from, or null for a single file. */
  sources: string[] | null;
}

/** A product code used by two files is two products, not one: it is renamed `P1@1`, `P1@2` (the number of the file) so their rows never mix. */
export const RENAMED_REF = /@\d+$/;

export function mergeParts(parts: SheetPart[]): Merged {
  if (parts.length === 1) {
    const only = parts[0]!;
    return { csv: only.csv, lines: only.lines, sources: null };
  }
  const tables = parts.map((p) => parseCsv(p.csv));
  const headers = tables.map((t) => (t[0] ?? []).map((h) => h.trim()));
  const attrs: string[] = [];
  for (const h of headers)
    for (const c of h) if (c.startsWith("attribute:") && !attrs.includes(c)) attrs.push(c);
  const header = [...BASE_COLUMNS, BRAND_COLUMN, BARCODE_COLUMN, ...attrs];

  // product codes that more than one file uses
  const filesOfRef = new Map<string, Set<number>>();
  tables.forEach((t, k) => {
    const at = headers[k]!.indexOf("product_ref");
    if (at < 0) return;
    for (let r = 1; r < t.length; r++) {
      const ref = (t[r]![at] ?? "").trim();
      if (ref === "") continue;
      const set = filesOfRef.get(ref) ?? new Set<number>();
      set.add(k);
      filesOfRef.set(ref, set);
    }
  });

  const rows: string[][] = [];
  const lines: number[] = [];
  const sources: string[] = [];
  tables.forEach((t, k) => {
    const idx = new Map(headers[k]!.map((h, i) => [h, i]));
    for (let r = 1; r < t.length; r++) {
      const row = t[r]!;
      rows.push(
        header.map((col) => {
          const at = idx.get(col);
          const v = at === undefined ? "" : (row[at] ?? "");
          if (col === "product_ref" && (filesOfRef.get(v.trim())?.size ?? 0) > 1)
            return `${v.trim()}@${k + 1}`;
          return v;
        }),
      );
      lines.push(parts[k]!.lines?.[r - 1] ?? r + 1);
      sources.push(parts[k]!.name);
    }
  });
  return {
    csv: [header, ...rows].map((r) => r.map(csvField).join(",")).join("\r\n"),
    lines,
    sources,
  };
}
