import { csvField, parseCsv } from "./csv";
import { MAX_ROWS } from "./model";

/**
 * Excel (.xlsx) in and out of the bulk upload. The rest of the importer reads CSV text, so an Excel file is turned into the
 * same CSV text first and checked by the one set of rules (`parseImport`); nothing else in the importer knows about Excel.
 * The two libraries are loaded only when an Excel file is read or written, so the page itself does not get heavier.
 */

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** An Excel file is a zip with formatting around the data, so its limit is larger than the CSV one (the row limit is the same). */
export const MAX_XLSX_BYTES = 2 * 1024 * 1024;

export const isXlsxFile = (file: Pick<File, "name" | "type">): boolean =>
  /\.xlsx$/i.test(file.name) || file.type === XLSX_MIME;

/** One cell as the importer expects to read it from CSV: text as typed, numbers without a format, yes/no for a tick box. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string") return v;
  // a formula result or rich text object: use its plain value when it has one
  const inner = (v as { value?: unknown }).value;
  return inner === undefined ? "" : cellText(inner);
}

/** Reads the FIRST sheet of an Excel file and returns it as CSV text. Throws when the file is not a readable .xlsx. */
export async function xlsxToCsv(file: Blob | ArrayBuffer): Promise<string> {
  const { readSheet } = await import("read-excel-file/universal-single-thread");
  // A File or Blob is read to bytes; raw bytes (an ArrayBuffer, possibly from another realm) are passed on as they are.
  const input =
    typeof (file as Blob).arrayBuffer === "function" ? await (file as Blob).arrayBuffer() : file;
  const rows = (await readSheet(input)) as unknown[][];
  // Stop early on a huge sheet: the importer refuses more than MAX_ROWS anyway, and one extra row is enough for it to say so.
  const kept = rows.slice(0, MAX_ROWS + 3);
  return kept.map((r) => r.map((c) => csvField(cellText(c))).join(",")).join("\r\n");
}

export interface HelpSheet {
  name: string;
  /** The header row, then one row per line of help. Plain text. */
  rows: string[][];
}

/**
 * Turns the CSV text of a template into an .xlsx file: the template as the FIRST sheet (the importer reads the first one),
 * every cell as text (a code such as 0910 must keep its zero), a bold header that stays visible, and an optional help sheet.
 */
export async function csvToXlsx(csv: string, help?: HelpSheet): Promise<Blob> {
  const { default: writeXlsxFile } = await import("write-excel-file/universal-single-thread");
  const table = parseCsv(csv);
  const header = table[0] ?? [];
  const widths = header.map((h, i) =>
    Math.min(40, Math.max(12, ...table.slice(0, 4).map((r) => (r[i] ?? "").length), h.length + 2)),
  );
  const data = table.map((r, ri) =>
    header.map((_, ci) =>
      ri === 0
        ? { value: r[ci] ?? "", fontWeight: "bold" as const }
        : { value: r[ci] ?? "", type: String },
    ),
  );
  const sheets = [
    {
      sheet: "Products",
      data,
      columns: widths.map((width) => ({ width })),
      stickyRowsCount: 1,
    },
    ...(help
      ? [
          {
            sheet: help.name,
            data: help.rows.map((r, ri) =>
              r.map((value) =>
                ri === 0 ? { value, fontWeight: "bold" as const } : { value, type: String },
              ),
            ),
            columns: [{ width: 28 }, { width: 14 }, { width: 70 }],
          },
        ]
      : []),
  ];
  return await writeXlsxFile(sheets).toBlob();
}
