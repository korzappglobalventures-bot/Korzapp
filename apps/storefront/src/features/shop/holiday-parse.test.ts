import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: () => undefined, cacheTag: () => undefined }));
const rpc = vi.fn();
vi.mock("../../lib/supabase/anon", () => ({
  createAnonClient: () => ({ schema: () => ({ rpc }) }),
}));

import { getShop } from "./api";

const base = {
  slug: "s",
  display_name: "S",
  logo_path: null,
  description: null,
  maker_story: null,
  city: null,
  verified_maker: false,
};

describe("get_shop holiday key (0233)", () => {
  it("reads a holiday", async () => {
    rpc.mockResolvedValueOnce({
      data: {
        ...base,
        holiday: { from_day: "2027-01-01", to_day: "2027-01-05", message: "Back soon" },
      },
      error: null,
    });
    expect((await getShop("a"))?.holiday).toEqual({
      fromDay: "2027-01-01",
      toDay: "2027-01-05",
      message: "Back soon",
    });
  });
  it("is null when absent, null or malformed", async () => {
    rpc.mockResolvedValueOnce({ data: base, error: null });
    expect((await getShop("b"))?.holiday).toBeNull();
    rpc.mockResolvedValueOnce({ data: { ...base, holiday: null }, error: null });
    expect((await getShop("c"))?.holiday).toBeNull();
    rpc.mockResolvedValueOnce({
      data: { ...base, holiday: { from_day: "x", to_day: 3 } },
      error: null,
    });
    expect((await getShop("d"))?.holiday).toBeNull();
  });
});
