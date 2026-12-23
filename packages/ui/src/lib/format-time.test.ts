import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatRelative,
  formatSlot,
  formatTimeRange,
  fromIstInputValue,
  toIstInputValue,
} from "./format-time";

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

describe("formatDate", () => {
  it("prints a timestamp as the IST day, never ISO", () => {
    // 20:00 UTC on the 11th is 01:30 IST on the 12th.
    expect(formatDate("2026-12-11T20:00:00Z", "en")).toBe("12 Dec 2026");
    expect(formatDate("2026-12-12T10:00:00Z", "en", "long")).toBe("12 December 2026");
    expect(formatDate("2026-12-12T10:00:00Z", "en", "short")).toBe("12 Dec");
  });
  it("keeps a bare day on that day", () => {
    expect(formatDate("2026-12-12", "en")).toBe("12 Dec 2026");
  });
  it("renders Hindi month names with Western digits", () => {
    const out = formatDate("2026-12-12", "hi");
    expect(out).toMatch(/^12 /);
    expect(out).toContain("2026");
    expect(out).not.toContain("Dec");
  });
  it("returns empty for bad input", () => {
    expect(formatDate("nope", "en")).toBe("");
  });
});

describe("formatTimeRange and formatSlot", () => {
  it("prints a delivery slot in en-IN", () => {
    expect(formatTimeRange("2026-12-12T11:30:00Z", "2026-12-12T13:30:00Z", "en")).toBe(
      "12 Dec, 5–7 pm",
    );
    expect(formatSlot("2026-12-12", "17:00", "19:00", "en")).toBe("12 Dec, 5–7 pm");
  });
  it("shows minutes only when an end is off the hour", () => {
    expect(formatSlot("2026-12-12", "17:00", "19:30", "en")).toBe("12 Dec, 5:00 – 7:30 pm");
  });
  it("has a Hindi equivalent", () => {
    const out = formatSlot("2026-12-12", "17:00", "19:00", "hi");
    expect(out).toMatch(/^12 /);
    expect(out).toContain("5");
    expect(out).toContain("7");
  });
  it("returns empty for malformed slots", () => {
    expect(formatSlot("12/12/2026", "17:00", "19:00", "en")).toBe("");
    expect(formatTimeRange("x", "2026-12-12T13:30:00Z", "en")).toBe("");
  });
});

describe("IST datetime-local helpers", () => {
  it("shows an instant in IST", () => {
    expect(toIstInputValue("2026-12-12T12:00:00Z")).toBe("2026-12-12T17:30");
    expect(toIstInputValue("2026-12-31T20:00:00Z")).toBe("2027-01-01T01:30");
    expect(toIstInputValue(null)).toBe("");
    expect(toIstInputValue("bad")).toBe("");
  });
  it("reads a typed IST time back as UTC", () => {
    expect(fromIstInputValue("2026-12-12T17:30")).toBe("2026-12-12T12:00:00.000Z");
    expect(fromIstInputValue("2027-01-01T01:30")).toBe("2026-12-31T20:00:00.000Z");
  });
  it("round-trips", () => {
    const iso = "2026-06-01T03:15:00.000Z";
    expect(fromIstInputValue(toIstInputValue(iso))).toBe(iso);
  });
  it("refuses malformed and impossible values", () => {
    expect(fromIstInputValue("")).toBeNull();
    expect(fromIstInputValue("2026-02-31T10:00")).toBeNull();
    expect(fromIstInputValue("2026-12-12 17:30")).toBeNull();
    expect(fromIstInputValue("2026-12-12T24:00")).toBeNull();
  });
});
