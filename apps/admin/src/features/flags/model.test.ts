import { describe, expect, it } from "vitest";
import { checkBanner, knownFlags, mapFlagsError } from "./model";
import type { Flag } from "./schema";

const flag = (key: string): Flag => ({
  key,
  description: "",
  kind: "kill_switch",
  enabled: false,
  version: 0,
  payload: null,
  updated_at: null,
  changed_by_me: false,
});

describe("flags model", () => {
  it("shows only the defined switches, in a fixed order", () => {
    const out = knownFlags([
      flag("banner.maintenance"),
      flag("ai.paused"),
      flag("coupons.disabled"),
      flag("cod.disabled"),
      flag("prepaid.disabled"),
      flag("checkout.disabled"),
    ]);
    expect(out.map((f) => f.key)).toEqual([
      "checkout.disabled",
      "cod.disabled",
      "prepaid.disabled",
      "coupons.disabled",
      "banner.maintenance",
    ]);
  });
  it("requires English banner text and at most 280 characters", () => {
    expect(checkBanner("", "x")).toBe("en_required");
    expect(checkBanner("a".repeat(281), "")).toBe("too_long");
    expect(checkBanner("a", "ह".repeat(281))).toBe("too_long");
    expect(checkBanner("We are updating.", "")).toBe("ok");
  });
  it("maps server codes and never leaks raw text", () => {
    expect(mapFlagsError(new Error("version_conflict"))).toBe("conflict");
    expect(mapFlagsError(new Error("forbidden"))).toBe("forbidden");
    expect(mapFlagsError(new Error("Failed to fetch"))).toBe("network");
    expect(mapFlagsError(new Error("select * from secret"))).toBe("unknown");
  });
});
