import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../lib/supabase/server", () => ({ createClient: vi.fn() }));
import { pausedSellerIds } from "./api";

describe("pausedSellerIds", () => {
  it("reads the seller ids of shops with home delivery paused", () => {
    expect(
      pausedSellerIds({
        self_delivery_paused_sellers: [{ seller_id: "s1", seller_name: "A" }, { seller_id: "s2" }],
      }),
    ).toEqual(["s1", "s2"]);
  });
  it("an older database (no key) or a malformed answer means none", () => {
    expect(pausedSellerIds(undefined)).toEqual([]);
    expect(pausedSellerIds({})).toEqual([]);
    expect(pausedSellerIds({ self_delivery_paused_sellers: "x" })).toEqual([]);
    expect(pausedSellerIds({ self_delivery_paused_sellers: [{ seller_id: 5 }, null] })).toEqual([]);
  });
});
