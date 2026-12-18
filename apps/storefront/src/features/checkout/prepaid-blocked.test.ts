import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseDelivery } from "./delivery-api";
import { prepaidShopBlocked } from "./delivery";

const base = (switches: Record<string, unknown>) => ({
  switches: { checkout_open: true, cod_available: true, ...switches },
  delivery: { address_id: "a1", pincode: "560001", ok: true, sellers: [] },
});

describe("prepaid_blocked_sellers in the checkout preview (migration 0197)", () => {
  it("names the shops that cannot take online payment", () => {
    const v = parseDelivery(
      base({ prepaid_blocked_sellers: [{ seller_id: "s1", seller_name: "Clay House" }] }),
    );
    expect(v?.switches?.prepaidBlockedShops).toEqual(["Clay House"]);
    expect(prepaidShopBlocked(v)).toBe(true);
  });
  it("an answer from before 0197 (no key) blocks nothing", () => {
    const v = parseDelivery(base({}));
    expect(v?.switches?.prepaidBlockedShops).toEqual([]);
    expect(prepaidShopBlocked(v)).toBe(false);
  });
  it("no preview, nothing blocked", () => {
    expect(prepaidShopBlocked(null)).toBe(false);
  });
});
