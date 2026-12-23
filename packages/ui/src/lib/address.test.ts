import { describe, expect, it } from "vitest";
import { addressLines } from "./address";

describe("addressLines", () => {
  it("orders an order ship-to snapshot and drops ids, whatever the key order", () => {
    const shipTo = {
      pincode: "324001",
      address_id: "00000000-0000-0000-0000-000000000001",
      state_code: "RJ",
      city: "Kota",
      landmark: "Near Clock Tower",
      line2: "Talwandi",
      line1: "12 Station Road",
      phone_e164: "+919999900001",
      name: "Asha Verma",
    };
    expect(addressLines(shipTo)).toEqual([
      "Asha Verma",
      "12 Station Road",
      "Talwandi",
      "Near Clock Tower",
      "Kota",
      "RJ 324001",
      "+919999900001",
    ]);
  });
  it("reads the courier label shape and can leave out name and phone", () => {
    const to = { name: "A", line1: "L1", line2: null, city: "Kota", pincode: 324001, phone: "99" };
    expect(addressLines(to, { includeName: false, includePhone: false })).toEqual([
      "L1",
      "Kota",
      "324001",
    ]);
  });
  it("handles the minimal invoice customer snapshot and nothing at all", () => {
    expect(
      addressLines({ name: "B", city: "Kota", state: "Rajasthan", pincode: "324005" }),
    ).toEqual(["B", "Kota", "Rajasthan 324005"]);
    expect(addressLines(null)).toEqual([]);
    expect(addressLines(undefined)).toEqual([]);
  });
});
