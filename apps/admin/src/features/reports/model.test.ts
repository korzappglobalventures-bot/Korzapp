import { describe, expect, it } from "vitest";
import { csvCell, formatPct, ordersCsv, periodLabel, toCsv } from "./model";
import { ordersSchema } from "./schema";

describe("periodLabel", () => {
  it("reads a day or a month as written, without a time zone", () => {
    expect(periodLabel("2026-12-05", "day", "en")).toBe("5 Dec");
    expect(periodLabel("2026-04-01", "month", "en")).toBe("Apr 2026");
    expect(periodLabel("2026-04-01", "month", "hi")).toBe("अप्रैल 2026");
  });
});

describe("formatPct", () => {
  it("keeps null as null (no data is not 0%)", () => {
    expect(formatPct(null, "en")).toBeNull();
    expect(formatPct(12.5, "en")).toBe("12.5%");
  });
});

describe("csv", () => {
  it("quotes commas and quotes, and neutralises a formula", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell(null)).toBe("");
    expect(csvCell(-3)).toBe("-3");
  });

  it("writes the header and CRLF rows", () => {
    expect(toCsv([["a", "b", "", "", 1]])).toBe("section,metric,group,period,value\r\na,b,,,1\r\n");
  });

  it("exports only the aggregate rows of an orders report", () => {
    const d = ordersSchema.parse({
      window: "last_7d",
      from: "2026-12-09",
      to: "2026-12-15",
      bucket: "day",
      fy: null,
      as_of: "2026-12-15T10:00:00Z",
      orders_placed: 2,
      orders_cod: 1,
      orders_prepaid: 1,
      item_value_paise: 5000,
      series: [{ period: "2026-12-15", orders: 2 }],
      delivered_by_mode: [{ mode: "SELF", delivered: 1, median_hours: 3 }],
      failed_by_mode: [],
      codes_locked_now: 0,
      shipments_confirmed: 2,
      shipments_cancelled: 0,
      cancellation_rate_pct: 0,
      cancelled_by: { customer: 0, seller: 0, system: 0, admin: 0 },
    });
    const csv = ordersCsv(d);
    expect(csv).toContain("orders,orders_placed,,,2");
    expect(csv).toContain("orders,orders_placed_by_period,,2026-12-15,2");
    expect(csv).toContain("delivery,median_hours_order_to_delivery,SELF,,3");
    expect(csv.split("\r\n")[0]).toBe("section,metric,group,period,value");
  });
});
