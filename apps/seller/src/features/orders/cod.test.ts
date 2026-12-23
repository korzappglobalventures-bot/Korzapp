import { describe, expect, it } from "vitest";
import { codLine } from "./cod";

describe("codLine", () => {
  it("asks to collect cash only before the hand-over", () => {
    expect(codLine("cod", 49900, "packed")).toBe("collect");
    expect(codLine("cod", 49900, "out_for_delivery")).toBe("collect");
    expect(codLine("cod", 49900, "delivered")).toBe("handedOver");
    expect(codLine("cod", 49900, "picked_up_by_customer")).toBe("handedOver");
  });
  it("says nothing about cash for a cancelled or returned order, a prepaid order or a zero amount", () => {
    expect(codLine("cod", 49900, "cancelled")).toBeNull();
    expect(codLine("cod", 49900, "rto_delivered")).toBeNull();
    expect(codLine("prepaid", 49900, "packed")).toBeNull();
    expect(codLine("cod", 0, "packed")).toBeNull();
  });
});
