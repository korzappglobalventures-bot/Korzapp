import { describe, expect, it } from "vitest";
import { customerStage } from "./customer-stage";

describe("customerStage (D1)", () => {
  it("shows Delivered for a confirmed order whose shipments are all delivered", () => {
    expect(customerStage("confirmed", ["delivered"])).toEqual({
      kind: "shipment",
      status: "delivered",
    });
    expect(customerStage("confirmed", ["delivered", "picked_up_by_customer"])).toEqual({
      kind: "shipment",
      status: "delivered",
    });
  });
  it("shows the shipment furthest behind while nothing is delivered", () => {
    expect(customerStage("confirmed", ["in_transit", "packed"])).toEqual({
      kind: "shipment",
      status: "packed",
    });
  });
  it("says partly delivered when some shipments arrived and others are still on the way", () => {
    expect(customerStage("confirmed", ["delivered", "in_transit"])).toEqual({
      kind: "partly_delivered",
    });
  });
  it("keeps payment and cancellation states of the order, and orders with no shipment", () => {
    expect(customerStage("cancelled", ["cancelled"])).toEqual({
      kind: "order",
      status: "cancelled",
    });
    expect(customerStage("pending_payment", ["pending_payment"])).toEqual({
      kind: "order",
      status: "pending_payment",
    });
    expect(customerStage("confirmed", [])).toEqual({ kind: "order", status: "confirmed" });
  });
  it("shows a single shared end state such as cancelled, else falls back to the order", () => {
    expect(customerStage("confirmed", ["cancelled"])).toEqual({
      kind: "shipment",
      status: "cancelled",
    });
    expect(customerStage("confirmed", ["cancelled", "rto_delivered"])).toEqual({
      kind: "order",
      status: "confirmed",
    });
  });
});
