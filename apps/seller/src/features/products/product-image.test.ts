import { describe, expect, it } from "vitest";
import {
  planVariantWidths,
  productImagePath,
  productVariantPath,
  variantPathsOf,
} from "./product-image";

const SELLER = "5e580000-0000-7000-8000-000000000001";
const UUID = "0a0a0a0a-0000-4000-8000-000000000001";

describe("planVariantWidths", () => {
  it("makes both sizes for a wide photo", () =>
    expect(planVariantWidths(1600)).toEqual([640, 1280]));
  it("skips a size that is not narrower than the original", () => {
    expect(planVariantWidths(1000)).toEqual([640]);
    expect(planVariantWidths(1280)).toEqual([640]);
    expect(planVariantWidths(640)).toEqual([]);
  });
  it("makes nothing for a small photo", () => expect(planVariantWidths(300)).toEqual([]));
});

describe("product photo names", () => {
  const dir = `sellers/${SELLER}/products`;
  it("a photo without variants keeps the old name", () => {
    expect(productImagePath(SELLER, UUID)).toBe(`${dir}/${UUID}.webp`);
    expect(productImagePath(SELLER, UUID, [], 500)).toBe(`${dir}/${UUID}.webp`);
  });
  it("lists the variants, then the original's width", () => {
    expect(productImagePath(SELLER, UUID, [640, 1280], 1450)).toBe(
      `${dir}/${UUID}_640-1280-1450.webp`,
    );
    expect(productImagePath(SELLER, UUID, [640], 1000)).toBe(`${dir}/${UUID}_640-1000.webp`);
  });
  it("names a variant file", () =>
    expect(productVariantPath(SELLER, UUID, 640)).toBe(`${dir}/${UUID}-640.webp`));
  it("derives the variant files from the original's path, with or without the bucket", () => {
    const name = productImagePath(SELLER, UUID, [640, 1280], 1450);
    const want = [`${dir}/${UUID}-640.webp`, `${dir}/${UUID}-1280.webp`];
    expect(variantPathsOf(name)).toEqual(want);
    expect(variantPathsOf(`product-media/${name}`)).toEqual(want);
  });
  it("an old photo has no variant files", () => {
    expect(variantPathsOf(`${dir}/${UUID}.webp`)).toEqual([]);
    expect(variantPathsOf("/demo/pot.jpg")).toEqual([]);
  });
});
