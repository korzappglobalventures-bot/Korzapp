import { describe, expect, it } from "vitest";
import { catalogues } from "@korza/i18n";
import { NEXT_KEYS, orderNextKey, shipmentNextKey, type ShipmentLike } from "./next-step";

const ship = (
  done: string[],
  rest: string[],
  terminal: "cancelled" | null = null,
): ShipmentLike => ({
  terminal,
  steps: [
    ...done.map((key) => ({ key, state: "done" as const })),
    ...rest.map((key, i) => ({
      key,
      state: i === 0 ? ("current" as const) : ("pending" as const),
    })),
  ],
});
const base = { orderStatus: "confirmed", paymentMethod: "cod", refundOpen: false, refunded: false };

describe("next step", () => {
  it("is keyed by the last done step, even when shipped stays pending for self delivery", () => {
    const s = ship(
      ["placed", "confirmed", "seller_accepted", "packed"],
      ["shipped", "out_for_delivery", "delivered"],
    );
    expect(shipmentNextKey(s)).toBe("packed");
    const out = {
      terminal: null,
      steps: [
        { key: "placed", state: "done" },
        { key: "packed", state: "done" },
        { key: "shipped", state: "current" },
        { key: "out_for_delivery", state: "done" },
        { key: "delivered", state: "pending" },
      ],
    } as ShipmentLike;
    expect(shipmentNextKey(out)).toBe("out_for_delivery");
  });
  it("uses the slowest live shipment", () => {
    const fast = ship(["placed", "confirmed", "seller_accepted", "packed"], ["shipped"]);
    const slow = ship(["placed"], ["confirmed"]);
    expect(orderNextKey({ ...base, shipments: [fast, slow] })).toBe("placed");
  });
  it("covers payment, cancellation and refunds", () => {
    expect(
      orderNextKey({
        ...base,
        orderStatus: "pending_payment",
        paymentMethod: "prepaid",
        shipments: [],
      }),
    ).toBe("awaitingPayment");
    expect(orderNextKey({ ...base, orderStatus: "payment_failed", shipments: [] })).toBe(
      "paymentFailed",
    );
    const c = ship(["placed"], [], "cancelled");
    expect(orderNextKey({ ...base, orderStatus: "cancelled", shipments: [c] })).toBe("cancelled");
    expect(
      orderNextKey({ ...base, orderStatus: "cancelled", refundOpen: true, shipments: [c] }),
    ).toBe("refundOpen");
    expect(
      orderNextKey({ ...base, orderStatus: "cancelled", refunded: true, shipments: [c] }),
    ).toBe("refunded");
  });
  it("falls back for a step it does not know", () => {
    expect(shipmentNextKey(ship(["placed", "teleported"], []))).toBe("unknown");
  });
});

describe("copy parity", () => {
  type Tree = { [k: string]: string | Tree };
  const orders = (l: "en" | "hi") => (catalogues[l] as unknown as { orders: Tree }).orders;
  const leaves = (t: Tree, p = ""): string[] =>
    Object.entries(t).flatMap(([k, v]) =>
      typeof v === "string" ? [`${p}${k}`] : leaves(v, `${p}${k}.`),
    );

  it.each(["en", "hi"] as const)(
    "%s has a sentence for every next key and every timeline step",
    (l) => {
      const next = orders(l)["next"] as Tree;
      for (const k of NEXT_KEYS) expect(typeof next[k], k).toBe("string");
      const steps = Object.keys((orders("en")["timeline"] as Tree)["steps"] as Tree).filter(
        (k) => k !== "cancelled",
      );
      for (const k of steps) expect(NEXT_KEYS as readonly string[], k).toContain(k);
    },
  );
  it("hi has the same buyAgain and next keys as en", () => {
    for (const part of ["buyAgain", "next"]) {
      expect(leaves(orders("hi")[part] as Tree).sort(), part).toEqual(
        leaves(orders("en")[part] as Tree).sort(),
      );
    }
  });
});
