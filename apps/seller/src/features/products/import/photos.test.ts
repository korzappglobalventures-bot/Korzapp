import { describe, expect, it } from "vitest";
import { isImageFile, photoCount, planPhotos, type PhotoRow } from "./photos";

const f = (name: string, type = "image/jpeg") => new File(["x"], name, { type });
const rows: PhotoRow[] = [
  { ref: "P1", skuCode: "POT-S", title: "Blue clay pot" },
  { ref: "P1", skuCode: "POT-L", title: "Blue clay pot" },
  { ref: "P2", skuCode: "LAMP-1", title: "Painted lamp" },
  { ref: "P3", skuCode: "P3-X", title: "Brass diya" },
];
const names = (l: File[] | undefined) => (l ?? []).map((x) => x.name);

describe("photos matched by file name", () => {
  it("matches the product code, with a place after it", () => {
    const p = planPhotos([f("P1-3.jpg"), f("P1.jpg"), f("p1_2.PNG"), f("P2.webp")], rows);
    expect(names(p.byRef.get("P1"))).toEqual(["P1.jpg", "p1_2.PNG", "P1-3.jpg"]);
    expect(names(p.byRef.get("P2"))).toEqual(["P2.webp"]);
    expect(photoCount(p)).toBe(4);
  });
  it("matches a variant code or the product name, and goes to the product", () => {
    const p = planPhotos([f("POT-L.jpg"), f("Painted lamp 2.jpg"), f("brass diya.jpg")], rows);
    expect(names(p.byRef.get("P1"))).toEqual(["POT-L.jpg"]);
    expect(names(p.byRef.get("P2"))).toEqual(["Painted lamp 2.jpg"]);
    expect(names(p.byRef.get("P3"))).toEqual(["brass diya.jpg"]);
  });
  it("a name that is a code of its own is not read as a code plus a place", () => {
    const withP13 = [...rows, { ref: "P1-3", skuCode: "Q", title: "Other" }];
    const p = planPhotos([f("P1-3.jpg")], withP13);
    expect(names(p.byRef.get("P1-3"))).toEqual(["P1-3.jpg"]);
    expect(p.byRef.has("P1")).toBe(false);
  });
  it("orders places as numbers, not as text (2 before 10)", () => {
    const p = planPhotos([f("P2-10.jpg"), f("P2-2.jpg"), f("P2-1.jpg")], rows);
    expect(names(p.byRef.get("P2"))).toEqual(["P2-1.jpg", "P2-2.jpg", "P2-10.jpg"]);
  });
  it("sets aside what matches nothing, what is not a picture, what fits two products and what is too many", () => {
    const clash: PhotoRow[] = [
      { ref: "A", skuCode: "SAME", title: "One" },
      { ref: "B", skuCode: "SAME", title: "Two" },
    ];
    const many = Array.from({ length: 10 }, (_, i) => f(`A-${i + 1}.jpg`));
    const p = planPhotos(
      [f("nothing.jpg"), f("notes.pdf", "application/pdf"), f("SAME.jpg"), ...many],
      clash,
    );
    expect(names(p.unmatched)).toEqual(["nothing.jpg"]);
    expect(names(p.notImage)).toEqual(["notes.pdf"]);
    expect(names(p.ambiguous)).toEqual(["SAME.jpg"]);
    expect(p.byRef.get("A")).toHaveLength(8);
    expect(p.tooMany).toHaveLength(2);
  });
  it("knows a picture by its type or its ending", () => {
    expect(isImageFile(f("a.heic", ""))).toBe(true);
    expect(isImageFile(f("a.pdf", "application/pdf"))).toBe(false);
  });
});
