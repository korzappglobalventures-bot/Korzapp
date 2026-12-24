import { describe, expect, it } from "vitest";
import { formatValue, infoFor, mapConfigError, parseValue } from "./model";
import type { KeyInfo } from "./schema";

const keys: KeyInfo[] = [
  { key: "wishlist.max_items", kind: "number", value_type: "int", allowed: null, is_prefix: false },
  { key: "commission.min_bps", kind: "number", value_type: "bps", allowed: null, is_prefix: false },
  { key: "cod.enabled", kind: "boolean", value_type: "bool", allowed: null, is_prefix: false },
  {
    key: "returns.refund_trigger",
    kind: "text",
    value_type: "text",
    allowed: ["pickup", "qc"],
    is_prefix: false,
  },
  { key: "notify.provider.", kind: "text", value_type: "text", allowed: null, is_prefix: true },
  { key: "things.list", kind: "list", value_type: "json", allowed: null, is_prefix: false },
];

describe("infoFor", () => {
  it("finds an exact key and a prefix key, and nothing for a bare prefix or an unknown key", () => {
    expect(infoFor(keys, "wishlist.max_items")?.kind).toBe("number");
    expect(infoFor(keys, "notify.provider.sms")?.is_prefix).toBe(true);
    expect(infoFor(keys, "notify.provider.")).toBeNull();
    expect(infoFor(keys, "notify.provider.SMS")).toBeNull();
    expect(infoFor(keys, "env.name")).toBeNull();
    expect(infoFor(keys, "  ")).toBeNull();
  });
});

describe("parseValue", () => {
  const num = keys[0]!;
  const bps = keys[1]!;
  it("accepts whole numbers only and respects the technical caps", () => {
    expect(parseValue(num, "50")).toEqual({ ok: true, value: 50 });
    expect(parseValue(num, "-1")).toEqual({ ok: false, error: "number" });
    expect(parseValue(num, "1.5")).toEqual({ ok: false, error: "number" });
    expect(parseValue(num, "5000000000")).toEqual({ ok: false, error: "number" });
    expect(parseValue(bps, "10001")).toEqual({ ok: false, error: "number" });
    expect(parseValue(bps, "10000")).toEqual({ ok: true, value: 10000 });
    expect(parseValue(num, "")).toEqual({ ok: false, error: "empty" });
  });
  it("handles boolean, allowed words, free text and lists", () => {
    expect(parseValue(keys[2]!, "true")).toEqual({ ok: true, value: true });
    expect(parseValue(keys[2]!, "yes")).toEqual({ ok: false, error: "choice" });
    expect(parseValue(keys[3]!, "qc")).toEqual({ ok: true, value: "qc" });
    expect(parseValue(keys[3]!, "other")).toEqual({ ok: false, error: "choice" });
    expect(parseValue(keys[4]!, "sandbox")).toEqual({ ok: true, value: "sandbox" });
    expect(parseValue(keys[4]!, "x".repeat(201))).toEqual({ ok: false, error: "text" });
    expect(parseValue(keys[5]!, "a\n\n b ")).toEqual({ ok: true, value: ["a", "b"] });
  });
});

describe("formatValue and mapConfigError", () => {
  it("shows words without quotes and nothing for a missing value", () => {
    expect(formatValue("qc")).toBe("qc");
    expect(formatValue(7)).toBe("7");
    expect(formatValue(null)).toBe("");
    expect(formatValue(["a", "b"])).toBe("a, b");
  });
  it("maps the server codes and never shows raw text", () => {
    expect(mapConfigError(new Error("maker_checker"))).toBe("makerChecker");
    expect(mapConfigError(new Error("stale"))).toBe("stale");
    expect(mapConfigError(new Error("not_authenticated"))).toBe("forbidden");
    expect(mapConfigError(new Error("TypeError: Failed to fetch"))).toBe("network");
    expect(mapConfigError(new Error("something odd"))).toBe("unknown");
  });
});
