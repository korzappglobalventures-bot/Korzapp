import { describe, expect, it, vi } from "vitest";
import { approveMany } from "./bulk-approve";
import type { ReviewProduct } from "./schema";

const p = (id: string, status = "in_review") =>
  ({ product_id: id, title: "T" + id, status, version: 5 }) as unknown as ReviewProduct;

describe("approveMany", () => {
  it("approves listings in review, leaves the rest, and reports a refusal without stopping", async () => {
    const decide = vi.fn(async (a: { productId: string }) => {
      if (a.productId === "b") throw new Error("maker_checker");
      return p(a.productId, "published");
    });
    const out = await approveMany(["a", "b", "c", "d", "a"], {
      read: async (id) => (id === "c" ? p(id, "published") : id === "d" ? p(id) : p(id)),
      decide: decide as never,
    });
    expect(out).toMatchObject({ approved: 2, skipped: 1, failed: 1 });
    expect(decide.mock.calls.map((c) => c[0].productId)).toEqual(["a", "b", "d"]);
    expect(decide.mock.calls[0]![0]).toMatchObject({
      decision: "approve",
      reason: null,
      expectedVersion: 5,
      idempotencyKey: "bulk-approve-a-5",
    });
    expect(out.items.find((i) => i.id === "b")).toMatchObject({
      result: "failed",
      reason: "maker_checker",
    });
    expect(out.items.find((i) => i.id === "c")).toMatchObject({
      result: "skipped",
      reason: "not_reviewable",
    });
  });

  it("a listing that cannot be read is a failure with its id", async () => {
    const out = await approveMany(["x"], {
      read: async () => {
        throw new Error("not_found");
      },
      decide: vi.fn() as never,
    });
    expect(out.items[0]).toMatchObject({ id: "x", title: "x", result: "failed" });
  });
});
