import { describe, expect, it } from "vitest";
import { legalDate } from "./legal-date";

describe("legalDate", () => {
  it("puts the day first in English (en-IN), not the US order", () => {
    expect(legalDate("2026-12-12T06:00:00Z", "en")).toBe("12 December 2026");
  });
  it("formats Hindi with hi-IN", () => {
    expect(legalDate("2026-12-12T06:00:00Z", "hi")).toContain("2026");
    expect(legalDate("2026-12-12T06:00:00Z", "hi")).toMatch(/^12 /);
  });
  it("reads the day in IST", () => {
    expect(legalDate("2026-12-12T20:00:00Z", "en")).toBe("13 December 2026");
  });
  it("returns an empty string for a bad date instead of 'Invalid Date'", () => {
    expect(legalDate("not a date", "en")).toBe("");
  });
});
