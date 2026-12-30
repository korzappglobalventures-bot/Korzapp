import { describe, expect, it, vi } from "vitest";
import { submitMany } from "./bulk-submit";
import type { ProductDetail } from "./detail-schema";

const product = (o: Partial<ProductDetail> & { product_id: string }) =>
  ({
    title: `P-${o.product_id}`,
    status: "draft",
    version: 3,
    can_submit: true,
    missing: [],
    ...o,
  }) as unknown as ProductDetail;

describe("submitMany", () => {
  it("sends only what the server says can be sent, and says why the rest was not", async () => {
    const db: Record<string, ProductDetail> = {
      a: product({ product_id: "a" }),
      b: product({ product_id: "b", can_submit: false, missing: ["image", "attribute:x"] }),
      c: product({ product_id: "c", status: "published" }),
      d: product({ product_id: "d", status: "rejected" }),
    };
    const submit = vi.fn(async (a: { productId: string }) => db[a.productId]!);
    const progress: number[] = [];
    const out = await submitMany(["a", "b", "c", "d", "a"], {
      read: async (id) => db[id]!,
      submit: submit as never,
      onProgress: (d) => progress.push(d),
    });
    expect(out).toMatchObject({ sent: 2, blocked: 1, skipped: 1, failed: 0 });
    expect(submit.mock.calls.map((c) => c[0].productId)).toEqual(["a", "d"]);
    expect(submit.mock.calls[0]![0]).toMatchObject({
      expectedVersion: 3,
      idempotencyKey: "bulk-submit-a-3",
    });
    expect(out.items.find((i) => i.id === "b")?.missing).toEqual(["image", "attribute:x"]);
    expect(progress).toEqual([1, 2, 3, 4]); // the repeated id is sent once
  });

  it("one failure never stops the rest", async () => {
    const submit = vi.fn(async (a: { productId: string }) => {
      if (a.productId === "a") throw new Error("stale_version");
      return product({ product_id: a.productId });
    });
    const out = await submitMany(["a", "b"], {
      read: async (id) => product({ product_id: id }),
      submit: submit as never,
    });
    expect(out).toMatchObject({ sent: 1, failed: 1 });
    expect(out.items[0]).toMatchObject({ id: "a", result: "failed", error: "stale_version" });
  });

  it("a product that cannot even be read is a failure with its id", async () => {
    const out = await submitMany(["x"], {
      read: async () => {
        throw new Error("not_found");
      },
      submit: vi.fn() as never,
    });
    expect(out.failed).toBe(1);
    expect(out.items[0]!.title).toBe("x");
  });

  it("stops when aborted", async () => {
    const ac = new AbortController();
    const out = await submitMany(["a", "b"], {
      signal: ac.signal,
      read: async (id) => {
        ac.abort();
        return product({ product_id: id });
      },
      submit: (async (a: { productId: string }) => product({ product_id: a.productId })) as never,
    });
    expect(out.items).toHaveLength(1);
  });
});
