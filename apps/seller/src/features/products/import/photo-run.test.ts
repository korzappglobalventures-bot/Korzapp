import { beforeEach, describe, expect, it, vi } from "vitest";

const added: { productId: string; alt: string | null; key: string }[] = [];
let failName: string | null = null;
vi.mock("../api", () => ({
  addProductImage: vi.fn(
    async (a: { productId: string; alt: string | null; idempotencyKey: string }) => {
      if (failName && a.idempotencyKey.includes(failName)) throw new Error("boom");
      added.push({ productId: a.productId, alt: a.alt, key: a.idempotencyKey });
      return {};
    },
  ),
}));
vi.mock("../product-image", () => ({
  ImageError: class ImageError extends Error {},
  MAX_PRODUCT_IMAGES: 8,
  compressProductImageSet: vi.fn(async () => ({
    original: new Blob(["x"]),
    width: 100,
    variants: [],
  })),
}));

import { runPhotos } from "./photo-run";

const f = (name: string) => new File(["x"], name, { type: "image/jpeg" });
const jobs = () => [
  {
    ref: "P1",
    productId: "prod-1",
    title: "Blue clay pot",
    files: [f("P1.jpg"), f("P1-2.jpg"), f("P1-3.jpg")],
  },
  { ref: "P2", productId: "prod-2", title: "Painted lamp", files: [f("P2.jpg")] },
];

beforeEach(() => {
  added.length = 0;
  failName = null;
});

describe("adding the matched photos", () => {
  it("adds every photo, the first of a product first, describing it with the product name", async () => {
    const progress: number[] = [];
    const s = await runPhotos({
      jobs: jobs(),
      sellerId: "s1",
      importId: "imp",
      onProgress: (d) => progress.push(d),
    });
    expect(s).toMatchObject({ added: 4, failed: 0, productsWithPhoto: 2, cancelled: false });
    const p1 = added.filter((a) => a.productId === "prod-1").map((a) => a.key);
    expect(p1.map((k) => k.replace("imp-ph-P1-", "").split("-")[0])).toEqual(["0", "1", "2"]);
    expect(added.every((a) => a.alt !== null)).toBe(true);
    expect(added.find((a) => a.productId === "prod-2")!.alt).toBe("Painted lamp");
    expect(progress.sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  });

  it("reports a photo that fails and still adds the others", async () => {
    failName = "P1-2.jpg";
    const s = await runPhotos({ jobs: jobs(), sellerId: "s1", importId: "imp" });
    expect(s.added).toBe(3);
    expect(s.failed).toBe(1);
    const bad = s.results.find((r) => r.status === "failed")!;
    expect(bad.name).toBe("P1-2.jpg");
    expect(bad.error).toBeTruthy();
    expect(s.productsWithPhoto).toBe(2);
  });

  it("stops when asked: what was not reached is skipped, not failed", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const s = await runPhotos({
      jobs: jobs(),
      sellerId: "s1",
      importId: "imp",
      signal: ctl.signal,
    });
    expect(s).toMatchObject({ added: 0, failed: 0, cancelled: true });
    expect(s.results.every((r) => r.status === "skipped")).toBe(true);
  });
});
