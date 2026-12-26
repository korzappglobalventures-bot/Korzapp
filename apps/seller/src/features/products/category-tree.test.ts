import { describe, expect, it } from "vitest";
import { categoryName, orderAsTree } from "./category-tree";

const c = (id: string, parent_id: string | null, name = id) => ({ id, parent_id, name });

describe("orderAsTree", () => {
  it("puts each group before its own children, not all groups first", () => {
    // The server order: every depth-1 row, then every depth-2 row.
    const fromServer = [
      c("food", null),
      c("fashion", null),
      c("grocery", "food"),
      c("dairy", "food"),
      c("mens", "fashion"),
    ];
    expect(orderAsTree(fromServer).map((x) => x.id)).toEqual([
      "food",
      "grocery",
      "dairy",
      "fashion",
      "mens",
    ]);
  });

  it("keeps the server order among brothers and sisters", () => {
    const rows = [c("b", null), c("a", null), c("b2", "b"), c("b1", "b")];
    expect(orderAsTree(rows).map((x) => x.id)).toEqual(["b", "b2", "b1", "a"]);
  });

  it("shows a child whose parent is missing at the top level and drops nothing", () => {
    const rows = [c("root", null), c("orphan", "hidden-parent")];
    expect(orderAsTree(rows).map((x) => x.id)).toEqual(["root", "orphan"]);
  });

  it("goes deeper than two levels and survives a parent loop", () => {
    const deep = [c("a", null), c("b", "a"), c("c", "b")];
    expect(orderAsTree(deep).map((x) => x.id)).toEqual(["a", "b", "c"]);
    const loop = [c("x", "y"), c("y", "x")];
    expect(orderAsTree(loop).map((x) => x.id)).toEqual(["x", "y"]);
  });

  it("returns an empty list for an empty list", () => {
    expect(orderAsTree([])).toEqual([]);
  });
});

describe("categoryName", () => {
  it("uses the Hindi name only in Hindi and only when one is set", () => {
    const cat = { name: "Fashion", name_hi: "फैशन" };
    expect(categoryName(cat, "hi")).toBe("फैशन");
    expect(categoryName(cat, "en")).toBe("Fashion");
    expect(categoryName({ name: "Fashion", name_hi: null }, "hi")).toBe("Fashion");
    expect(categoryName({ name: "Fashion" }, "hi")).toBe("Fashion");
  });
});
