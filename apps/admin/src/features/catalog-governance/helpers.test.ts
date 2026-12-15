import { describe, expect, it } from "vitest";
import {
  bpsToPercent,
  changeLines,
  errorKey,
  orderTree,
  parseEnumText,
  percentToBps,
  previewFields,
  startOfDayIst,
} from "./helpers";
import type { Category, HistoryRow } from "./schema";

const cat = (id: string, parent: string | null, name: string, depth: number): Category => ({
  id,
  parent_id: parent,
  slug: id,
  name,
  depth,
  sort_order: 1,
  wave: 1,
  active: true,
  restricted: false,
  required_licences: [],
  child_count: 0,
  attribute_count: 0,
  live_products: 0,
  live_sellers: 0,
});

describe("catalog governance helpers", () => {
  it("orders a tree parent first, then its children, and keeps an orphan at the top", () => {
    const list = [
      cat("b1", "b", "B child", 2),
      cat("a", null, "A", 1),
      cat("b", null, "B", 1),
      cat("x", "gone", "Orphan", 2),
    ];
    expect(orderTree(list).map((c) => c.id)).toEqual(["a", "b", "b1", "x"]);
  });

  it("shows basis points as a percentage and reads a percentage back", () => {
    expect(bpsToPercent(500)).toBe("5%");
    expect(bpsToPercent(1250)).toBe("12.5%");
    expect(bpsToPercent(0)).toBe("0%");
    expect(percentToBps("12.5")).toBe(1250);
    expect(percentToBps("28")).toBe(2800);
    expect(percentToBps("28.5")).toBeNull();
    expect(percentToBps("abc")).toBeNull();
    expect(percentToBps("")).toBeNull();
  });

  it("reads options one per line or comma, without blanks or repeats", () => {
    expect(parseEnumText("red\n blue ,red,, green")).toEqual(["red", "blue", "green"]);
  });

  it("turns a date into the start of that day in India", () => {
    expect(startOfDayIst("2027-04-01")).toBe("2027-04-01T00:00:00+05:30");
  });

  it("puts required fields first in the seller form preview", () => {
    const f = previewFields([
      { code: "b", label: "B", type: "text", required: false, enum_values: null },
      { code: "a", label: "A", type: "enum", required: true, enum_values: ["x"] },
    ]);
    expect(f.map((x) => x.code)).toEqual(["a", "b"]);
    expect(f[0]?.options).toEqual(["x"]);
  });

  it("maps server codes to message keys, with a fallback", () => {
    expect(errorKey("category_has_live_products")).toBe("category_has_live_products");
    expect(errorKey("not_authenticated")).toBe("forbidden");
    expect(errorKey("Failed to fetch")).toBe("network");
    expect(errorKey("weird")).toBe("unknown");
  });

  it("lists the changed fields of a history row without the impact block", () => {
    const row: HistoryRow = {
      at: "2026-12-15T10:00:00Z",
      action: "catalog.category.update",
      actor_role: "staff",
      by_you: true,
      reason: "x",
      before: { wave: 1, required_licences: [] },
      after: { wave: 2, required_licences: ["fssai"], impact: { live_products: 3 } },
    };
    expect(changeLines(row)).toEqual(["wave: 1 -> 2", "required_licences: - -> fssai"]);
  });
});
