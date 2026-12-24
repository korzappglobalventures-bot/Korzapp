import { fetchStatement } from "./api";
import type { Statement } from "./schema";

export type StatementLine = Statement["items"][number];

/**
 * The most pages the download reads (25 lines each, so 5,000 lines). A technical guard against a runaway loop, not a
 * business rule: a shop with more lines gets the newest 5,000 and the sheet says so in its last row.
 */
export const STATEMENT_CSV_MAX_PAGES = 200;

/** Every line of the statement, newest first, page by page through api.seller_statement (the same read as the screen). */
export async function fetchWholeStatement(
  fetchPage: (after: Statement["next"]) => Promise<Statement> = fetchStatement,
): Promise<{ lines: StatementLine[]; truncated: boolean }> {
  const lines: StatementLine[] = [];
  let after: Statement["next"] = null;
  for (let page = 0; page < STATEMENT_CSV_MAX_PAGES; page++) {
    const res = await fetchPage(after);
    lines.push(...res.items);
    if (!res.next) return { lines, truncated: false };
    after = res.next;
  }
  return { lines, truncated: true };
}

/** "2026-12-11 15:30" in India time: sorts as text and reads the same in every spreadsheet. */
export function istStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return `${parts["year"]}-${parts["month"]}-${parts["day"]} ${parts["hour"]}:${parts["minute"]}`;
}

/** Rupees with two decimals, signed: a debit is negative so a column sum is the net movement. */
export function rupees(paise: number, direction: "C" | "D"): string {
  const value = (direction === "D" ? -paise : paise) / 100;
  return value.toFixed(2);
}

/**
 * One CSV cell. Quotes when needed, and a text cell that a spreadsheet would read as a formula (=, +, -, @, tab,
 * carriage return) gets a leading apostrophe, so a reference typed by someone else can never run as a formula.
 */
export function csvCell(value: string, kind: "text" | "number" = "text"): string {
  let v = value;
  if (kind === "text" && /^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export type CsvLabels = {
  header: [string, string, string, string, string, string];
  kind: (line: StatementLine) => string;
  status: (line: StatementLine) => string;
  truncatedNote: string;
};

/** The sheet: a header row, one row per line, CRLF line ends and a byte-order mark so Excel reads Hindi correctly. */
export function statementCsv(lines: StatementLine[], labels: CsvLabels, truncated = false): string {
  const rows = [labels.header.map((h) => csvCell(h))];
  for (const l of lines) {
    rows.push([
      csvCell(istStamp(l.at)),
      csvCell(labels.kind(l)),
      csvCell(l.order_no ?? ""),
      csvCell(l.reference ?? ""),
      csvCell(rupees(l.amount_paise, l.direction), "number"),
      csvCell(labels.status(l)),
    ]);
  }
  if (truncated) rows.push([csvCell(labels.truncatedNote)]);
  return `\uFEFF${rows.map((r) => r.join(",")).join("\r\n")}\r\n`;
}

/** Hands the text to the browser as a file download. */
export function downloadText(text: string, fileName: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
