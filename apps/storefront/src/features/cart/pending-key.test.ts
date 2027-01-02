import { describe, expect, it } from "vitest";
import { activeKey, pendingKey } from "./pending-key";

function form(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

describe("pendingKey", () => {
  it("names the Clear cart button only for the clear intent", () => {
    expect(pendingKey(form({ intent: "clear" }))).toBe("clear");
  });
  it("names the line for a quantity step and for remove", () => {
    expect(pendingKey(form({ intent: "set", item: "a1", qty: "2" }))).toBe("line:a1");
    expect(pendingKey(form({ intent: "remove", item: "a1" }))).toBe("line:a1");
  });
  it("never maps a line action to the clear button", () => {
    expect(pendingKey(form({ intent: "set", item: "a1" }))).not.toBe("clear");
  });
  it("gives no key for unknown or incomplete forms", () => {
    expect(pendingKey(form({ intent: "set" }))).toBeNull();
    expect(pendingKey(form({ intent: "set", item: "" }))).toBeNull();
    expect(pendingKey(form({ intent: "other", item: "a1" }))).toBeNull();
    expect(pendingKey(new FormData())).toBeNull();
  });
});

describe("activeKey", () => {
  it("shows the spinner only while pending", () => {
    expect(activeKey(true, "clear")).toBe("clear");
    expect(activeKey(false, "clear")).toBeNull();
    expect(activeKey(true, null)).toBeNull();
  });
});
