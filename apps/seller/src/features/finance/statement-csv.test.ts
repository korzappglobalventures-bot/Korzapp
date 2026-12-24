import { describe, expect, it, vi } from "vitest";
import {
  csvCell,
  fetchWholeStatement,
  istStamp,
  rupees,
  STATEMENT_CSV_MAX_PAGES,
  statementCsv,
  type StatementLine,
} from "./statement-csv";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const line = (over: Partial<StatementLine> = {}): StatementLine => ({
  line_id: 1,
  direction: "C",
  amount_paise: 39600,
  account: "seller_payable",
  kind: "sale",
  status: "posted",
  at: "2026-12-12T10:00:00Z",
  source_type: "shipment",
  order_no: "KZ-77",
  reference: null,
  ...over,
});

const labels = {
  header: ["Date", "Entry", "Order", "Reference", "Amount", "Status"] as [
    string,
    string,
    string,
    string,
    string,
    string,
  ],
  kind: () => "Sale, credited",
  status: (l: StatementLine) => (l.status === "pending" ? "waiting" : "Recorded"),
  truncatedNote: "Only the newest lines",
};

describe("statement CSV", () => {
  it("writes India time, signed rupees and quotes a cell with a comma", () => {
    expect(istStamp("2026-12-12T10:00:00Z")).toBe("2026-12-12 15:30");
    expect(rupees(39600, "C")).toBe("396.00");
    expect(rupees(150, "D")).toBe("-1.50");
    const csv = statementCsv(
      [line(), line({ line_id: 2, direction: "D", amount_paise: 500 })],
      labels,
    );
    expect(csv.startsWith("\uFEFFDate,Entry,Order,Reference,Amount,Status\r\n")).toBe(true);
    expect(csv).toContain('2026-12-12 15:30,"Sale, credited",KZ-77,,396.00,Recorded\r\n');
    expect(csv).toContain(",-5.00,");
  });

  it("never lets a text cell start a spreadsheet formula", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+91")).toBe("'+91");
    expect(csvCell("-5.00", "number")).toBe("-5.00");
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it("adds a note row when the download was cut short", () => {
    expect(statementCsv([line()], labels, true)).toContain("Only the newest lines\r\n");
  });

  it("reads every page and stops at the guard", async () => {
    const pages = vi
      .fn()
      .mockResolvedValueOnce({ items: [line()], next: { line_id: 1 } })
      .mockResolvedValueOnce({ items: [line({ line_id: 2 })], next: null });
    const all = await fetchWholeStatement(pages);
    expect(all.lines.map((l) => l.line_id)).toEqual([1, 2]);
    expect(all.truncated).toBe(false);
    expect(pages).toHaveBeenNthCalledWith(2, { line_id: 1 });

    const endless = vi.fn().mockResolvedValue({ items: [line()], next: { line_id: 1 } });
    const capped = await fetchWholeStatement(endless);
    expect(capped.truncated).toBe(true);
    expect(endless).toHaveBeenCalledTimes(STATEMENT_CSV_MAX_PAGES);
  });
});
