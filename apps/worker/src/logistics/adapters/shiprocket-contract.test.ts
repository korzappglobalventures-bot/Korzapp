import { describe, expect, it } from "vitest";
import { SHIPROCKET_CONTRACT } from "./shiprocket-contract.js";

describe("SHIPROCKET_CONTRACT", () => {
  it("is all unknown until the provider's written contract is in hand", () => {
    const { cod, ...wire } = SHIPROCKET_CONTRACT;
    for (const [k, v] of Object.entries(wire)) expect(v, k).toBeNull();
    expect(cod).toBe(false);
  });
});
