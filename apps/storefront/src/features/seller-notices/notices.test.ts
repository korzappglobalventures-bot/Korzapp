import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: () => undefined, cacheTag: () => undefined }));
vi.mock("../../lib/supabase/anon", () => ({ createAnonClient: () => ({}) }));

import { parseReadyBy } from "./api";
import { formatDay, noticesT } from "./notices-t";

describe("parseReadyBy", () => {
  it("reads the dates and the full flag", () => {
    expect(
      parseReadyBy({
        lead_days_min: 3,
        lead_days_max: 5,
        ready_by_from: "2027-01-12",
        ready_by_to: "2027-01-14",
        capacity_full_today: true,
      }),
    ).toEqual({ from: "2027-01-12", to: "2027-01-14", capacityFullToday: true });
  });
  it("gives nothing for null, odd shapes and bad dates", () => {
    expect(parseReadyBy(null)).toBeNull();
    expect(parseReadyBy("x")).toBeNull();
    expect(parseReadyBy({ ready_by_from: "12 Jan", ready_by_to: "2027-01-14" })).toBeNull();
    expect(parseReadyBy({ ready_by_from: "2027-01-12" })).toBeNull();
  });
});

describe("formatDay and the translator", () => {
  it("formats a calendar day without a time-zone shift", () => {
    expect(formatDay("2027-01-12", "en")).toContain("12");
    expect(formatDay("2027-01-12", "en")).toMatch(/Jan/);
    expect(formatDay("nope", "en")).toBe("nope");
  });
  it("writes whole sentences in both languages", () => {
    expect(noticesT("en")("readyBy.line", { date: "12 Jan" })).toBe("Ready by 12 Jan");
    expect(noticesT("hi")("readyBy.line", { date: "12 जन॰" })).toContain("12 जन॰");
  });
});

describe("holiday notice strings", () => {
  it("has the shop notice in both languages, different from each other", () => {
    const en = noticesT("en")("shopHoliday.title");
    const hi = noticesT("hi")("shopHoliday.title");
    expect(en).not.toBe(hi);
    expect(/[\u0900-\u097F]/.test(hi)).toBe(true);
  });
});
