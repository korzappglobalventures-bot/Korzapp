import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../lib/rpc", () => ({ callRpc: vi.fn(), RpcError: class extends Error {} }));

import { parseDeliveryEtas } from "./delivery-eta";
import { noticesT } from "../seller-notices/notices-t";

describe("parseDeliveryEtas", () => {
  it("reads valid windows and drops odd ones", () => {
    expect(
      parseDeliveryEtas([
        { shipment_id: "s1", from: "2026-12-24T10:30:00+00:00", to: "2026-12-24T12:30:00+00:00" },
        { shipment_id: "s2", from: "x", to: "y" },
        { shipment_id: "s3", from: "2026-12-24T12:30:00Z", to: "2026-12-24T10:30:00Z" },
        null,
        5,
      ]),
    ).toEqual([
      { shipmentId: "s1", from: "2026-12-24T10:30:00+00:00", to: "2026-12-24T12:30:00+00:00" },
    ]);
  });
  it("gives nothing for a non-array", () => {
    expect(parseDeliveryEtas(null)).toEqual([]);
    expect(parseDeliveryEtas({})).toEqual([]);
  });
});

describe("delivery window strings", () => {
  it("are in both languages", () => {
    const en = noticesT("en")("deliveryEta.line", { from: "A", to: "B" });
    const hi = noticesT("hi")("deliveryEta.line", { from: "A", to: "B" });
    expect(en).toBe("Expected between A and B");
    expect(/[\u0900-\u097F]/.test(hi)).toBe(true);
  });
});
