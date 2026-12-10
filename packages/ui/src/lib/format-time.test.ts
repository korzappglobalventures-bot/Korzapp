import { describe, expect, it } from "vitest";
import { formatDateTime, formatRelative } from "./format-time";

const now = new Date("2026-12-10T10:00:00Z");

describe("formatRelative", () => {
  it("uses the largest whole unit", () => {
    expect(formatRelative("2026-12-10T09:55:00Z", "en", now)).toBe("5 minutes ago");
    expect(formatRelative("2026-12-10T07:00:00Z", "en", now)).toBe("3 hours ago");
    expect(formatRelative("2026-12-08T10:00:00Z", "en", now)).toBe("2 days ago");
  });
  it("says now under a minute", () => {
    expect(formatRelative("2026-12-10T09:59:50Z", "en", now)).toBe("now");
  });
  it("returns empty for bad input", () => {
    expect(formatRelative("nope", "en", now)).toBe("");
    expect(formatDateTime("nope", "hi")).toBe("");
  });
  it("renders Hindi", () => {
    expect(formatRelative("2026-12-10T09:55:00Z", "hi", now)).toMatch(/मिनट/);
  });
});

describe("formatDateTime", () => {
  it("includes the year", () => {
    expect(formatDateTime("2026-12-10T10:00:00Z", "en")).toContain("2026");
  });
});
