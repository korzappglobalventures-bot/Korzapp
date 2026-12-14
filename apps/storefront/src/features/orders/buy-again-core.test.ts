import { describe, expect, it } from "vitest";
import {
  buildNote,
  judgeAfterAdd,
  parseBuyAgainNote,
  planAdds,
  reasonForError,
  runBuyAgain,
  runBuyAgainDetailed,
  type CartLineLike,
  type CartPort,
} from "./buy-again-core";

const A = "a0000000-0000-4000-8000-000000000001";
const B = "a0000000-0000-4000-8000-000000000002";
const C = "a0000000-0000-4000-8000-000000000003";

/** A fake cart that behaves like the real one: add merges, preview flags stock, and the port records calls. */
function fakeCart(opts: {
  start?: Record<string, number>;
  gone?: string[];
  stock?: Record<string, number>;
  failWith?: Record<string, string>;
}) {
  const lines = new Map<string, number>(Object.entries(opts.start ?? {}));
  const calls: string[] = [];
  const port: CartPort = {
    async snapshot(): Promise<CartLineLike[]> {
      return [...lines].map(([sku, qty]) => ({
        itemId: `item-${sku}`,
        skuId: sku,
        qty,
        problems: [
          ...(opts.gone?.includes(sku) ? ["unavailable"] : []),
          ...(opts.stock && (opts.stock[sku] ?? 99) < qty ? ["out_of_stock"] : []),
        ],
      }));
    },
    async add(sku, qty) {
      calls.push(`add ${sku} ${qty}`);
      const code = opts.failWith?.[sku];
      if (code) throw Object.assign(new Error(code), { code });
      lines.set(sku, Math.min(20, (lines.get(sku) ?? 0) + qty));
    },
    async setQty(itemId, qty) {
      calls.push(`set ${itemId} ${qty}`);
      lines.set(itemId.slice(5), qty);
    },
    async remove(itemId) {
      calls.push(`remove ${itemId}`);
      lines.delete(itemId.slice(5));
    },
  };
  return { port, lines, calls };
}

const order = (...l: [string, string, number][]) =>
  l.map(([skuId, title, qty]) => ({ skuId, title, variant: null, qty }));

describe("planAdds", () => {
  it("merges the same SKU on two lines and caps at 20", () => {
    const p = planAdds(order([A, "Vase", 12], [A, "Vase", 12], [B, "Lamp", 1]));
    expect(p.wanted).toEqual([
      { skuId: A, title: "Vase", qty: 20 },
      { skuId: B, title: "Lamp", qty: 1 },
    ]);
    expect(p.capped).toEqual(["Vase"]);
  });
  it("reports a line without a SKU instead of dropping it", () => {
    const p = planAdds([{ skuId: null, title: "Old", variant: "M", qty: 1 }]);
    expect(p.wanted).toEqual([]);
    expect(p.skipped).toEqual([{ title: "Old (M)", reason: "unavailable" }]);
  });
  it("does not re-add a customised line: its options must be chosen again", () => {
    const p = planAdds([
      { skuId: A, title: "Mug", variant: null, qty: 1, customisation: [{ code: "engraving" }] },
      { skuId: B, title: "Lamp", variant: null, qty: 1, customisation: [] },
    ]);
    expect(p.wanted).toEqual([{ skuId: B, title: "Lamp", qty: 1 }]);
    expect(p.skipped).toEqual([{ title: "Mug", reason: "customised" }]);
  });
  it("reports a missing or invalid customisation from the server as customised", () => {
    expect(reasonForError("customisation_required")).toBe("customised");
    expect(reasonForError("customisation_invalid_choice")).toBe("customised");
  });
});

describe("judgeAfterAdd", () => {
  it("restores the prior quantity, or removes a line that was not there", () => {
    const added = [
      { skuId: A, title: "Vase", qty: 2 },
      { skuId: B, title: "Lamp", qty: 1 },
    ];
    const after: CartLineLike[] = [
      { itemId: "i1", skuId: A, qty: 5, problems: ["out_of_stock"] },
      { itemId: "i2", skuId: B, qty: 1, problems: ["price_changed"] },
    ];
    const j = judgeAfterAdd(added, new Map([[A, 3]]), after);
    expect(j.rollbacks).toEqual([{ itemId: "i1", toQty: 3 }]);
    expect(j.skipped).toEqual([{ title: "Vase", reason: "out_of_stock" }]);
    expect(j.priceChanged).toEqual(["Lamp"]);
    expect(j.kept.map((w) => w.skuId)).toEqual([B]);
  });
});

describe("runBuyAgain", () => {
  it("adds everything when all is in stock", async () => {
    const { port, lines } = fakeCart({});
    const note = await runBuyAgain(order([A, "Vase", 2], [B, "Lamp", 1]), port);
    expect(note).toMatchObject({ added: 2, skipped: [] });
    expect([...lines]).toEqual([
      [A, 2],
      [B, 1],
    ]);
  });
  it("skips a sold-out item, rolls it back to what the cart held, and says why", async () => {
    const { port, lines } = fakeCart({ start: { A: 0, [B]: 1 }, stock: { [B]: 1 } });
    const note = await runBuyAgain(order([A, "Vase", 1], [B, "Lamp", 2]), port);
    expect(note.added).toBe(1);
    expect(note.skipped).toEqual([{ title: "Lamp", reason: "out_of_stock" }]);
    expect(lines.get(B)).toBe(1); // back to the one already in the cart
    expect(lines.get(A)).toBe(1);
  });
  it("removes a line that was only added by this action when it is out of stock", async () => {
    const { port, lines } = fakeCart({ stock: { [A]: 0 } });
    const note = await runBuyAgain(order([A, "Vase", 1]), port);
    expect(note.added).toBe(0);
    expect(lines.has(A)).toBe(false);
  });
  it("reports items the add path refuses, and keeps going", async () => {
    const { port, lines } = fakeCart({ failWith: { [A]: "unavailable" } });
    const note = await runBuyAgain(order([A, "Vase", 1], [B, "Lamp", 1]), port);
    expect(note.skipped).toEqual([{ title: "Vase", reason: "unavailable" }]);
    expect(note.added).toBe(1);
    expect(lines.get(B)).toBe(1);
  });
  it("stops adding after a rate limit and reports the rest as try again", async () => {
    const { port, calls } = fakeCart({ failWith: { [A]: "rate_limited" } });
    const note = await runBuyAgain(order([A, "Vase", 1], [B, "Lamp", 1], [C, "Pot", 1]), port);
    expect(calls).toEqual([`add ${A} 1`]);
    expect(note.added).toBe(0);
    expect(note.skipped.map((s) => s.reason)).toEqual(["try_again", "try_again", "try_again"]);
  });
  it("never reports a skipped item as added", async () => {
    const { port } = fakeCart({ gone: [B] });
    const note = await runBuyAgain(order([A, "Vase", 1], [B, "Lamp", 1]), port);
    expect(note.added + note.skipped.length).toBe(2);
  });
});

describe("runBuyAgainDetailed (the wishlist moves exactly what landed in the cart)", () => {
  it("names the SKUs that were kept, and only those", async () => {
    const { port } = fakeCart({ gone: [B], failWith: { [C]: "unavailable" } });
    const { note, keptSkuIds } = await runBuyAgainDetailed(
      order([A, "Vase", 1], [B, "Lamp", 1], [C, "Pot", 1]),
      port,
    );
    expect(keptSkuIds).toEqual([A]);
    expect(note.added).toBe(1);
    expect(note.skipped.map((s) => s.title).sort()).toEqual(["Lamp", "Pot"]);
  });
  it("keeps nothing when the add path refuses everything", async () => {
    const { port } = fakeCart({ failWith: { [A]: "unavailable" } });
    expect((await runBuyAgainDetailed(order([A, "Vase", 1]), port)).keptSkuIds).toEqual([]);
  });
});

describe("note cookie", () => {
  it("round-trips and ignores junk", () => {
    const n = buildNote({
      added: 1,
      skipped: [{ title: "Lamp", reason: "out_of_stock" }],
      capped: [],
      priceChanged: [],
    });
    expect(parseBuyAgainNote(JSON.stringify(n))).toEqual(n);
    expect(parseBuyAgainNote("not json")).toBeNull();
    expect(parseBuyAgainNote(JSON.stringify({ added: -1 }))).toBeNull();
    const odd = parseBuyAgainNote(
      JSON.stringify({ added: 0, skipped: [{ title: "x", reason: "<b>" }] }),
    );
    expect(odd?.skipped).toEqual([]);
  });
});
