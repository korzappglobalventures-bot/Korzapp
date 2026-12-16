import { describe, expect, it } from "vitest";
import { buildInput } from "./coupons-view";
import {
  actionsFor,
  bpsToPercent,
  isoToIst,
  istToIso,
  mapCouponsError,
  paiseToRupees,
  parseIds,
  percentToBps,
  rupeesToPaise,
} from "./model";
import type { Coupon } from "./schema";

describe("money and percent parsing", () => {
  it("turns rupees into exact paise and refuses anything unclear", () => {
    expect(rupeesToPaise("250")).toBe(25000);
    expect(rupeesToPaise("1,250.5")).toBe(125050);
    expect(rupeesToPaise("0.07")).toBe(7);
    for (const bad of ["", "abc", "1.234", "-5", "1e3", "12345678901"])
      expect(rupeesToPaise(bad)).toBeNull();
    expect(paiseToRupees(125050)).toBe("1250.50");
    expect(paiseToRupees(25000)).toBe("250");
  });
  it("turns percent into basis points inside 0.01 to 100", () => {
    expect(percentToBps("10")).toBe(1000);
    expect(percentToBps("12.5")).toBe(1250);
    expect(percentToBps("100")).toBe(10000);
    for (const bad of ["0", "100.01", "101", "-1", "1.234", "x"])
      expect(percentToBps(bad)).toBeNull();
    expect(bpsToPercent(1250)).toBe("12.5");
    expect(bpsToPercent(1000)).toBe("10");
    expect(bpsToPercent(10000)).toBe("100");
  });
});

describe("time and ids", () => {
  it("reads a desk time as India time and shows it back unchanged", () => {
    expect(istToIso("2030-01-01T10:30")).toBe("2030-01-01T10:30:00+05:30");
    expect(isoToIst("2030-01-01T05:00:00Z")).toBe("2030-01-01T10:30");
    expect(istToIso("")).toBeNull();
  });
  it("accepts only uuids, de-duplicated, at most fifty", () => {
    const a = "c0160000-0000-7000-8000-000000000001";
    expect(parseIds(` ${a}, ${a.toUpperCase()}\n`)).toEqual([a]);
    expect(parseIds("")).toEqual([]);
    expect(parseIds("not-an-id")).toBeNull();
  });
});

describe("buildInput", () => {
  const ok = {
    code: " save10 ",
    title: "",
    kind: "percent" as const,
    value: "10",
    maxDiscount: "200",
    minOrder: "",
    budget: "5000",
    perUser: "1",
    firstOrderOnly: false,
    autoApply: false,
    from: "2030-01-01T00:00",
    to: "2030-02-01T00:00",
    sellerId: "",
    categories: "",
    products: "",
  };
  it("builds the request in paise and basis points", () => {
    const r = buildInput(ok);
    expect("input" in r && r.input).toMatchObject({
      code: "SAVE10",
      value_bps: 1000,
      value_paise: null,
      max_discount_paise: 20000,
      min_order_paise: 0,
      budget_paise: 500000,
      per_user_limit: 1,
      valid_from: "2030-01-01T00:00:00+05:30",
    });
  });
  it("names every bad field at once", () => {
    const r = buildInput({
      ...ok,
      code: "a",
      value: "0",
      budget: "-1",
      perUser: "0",
      to: "2029-01-01T00:00",
    });
    expect("bad" in r && r.bad.sort()).toEqual(["budget", "code", "perUser", "to", "value"]);
  });
  it("a flat coupon sends no cap and no percent", () => {
    const r = buildInput({ ...ok, kind: "flat", value: "50", maxDiscount: "999" });
    expect("input" in r && r.input).toMatchObject({
      value_paise: 5000,
      value_bps: null,
      max_discount_paise: null,
    });
  });
});

describe("what the desk offers", () => {
  const base = {
    status: "draft",
    state: "draft",
    created_by_me: false,
    requested_by_me: false,
  } as unknown as Coupon;
  it("never lets the maker or requester decide", () => {
    const pending = { ...base, status: "pending_approval", state: "pending_approval" } as Coupon;
    expect(actionsFor(pending, { manage: true, approve: true }).approve).toBe(true);
    expect(
      actionsFor({ ...pending, requested_by_me: true }, { manage: true, approve: true }).approve,
    ).toBe(false);
    expect(
      actionsFor({ ...pending, created_by_me: true }, { manage: true, approve: true }).reject,
    ).toBe(false);
    expect(actionsFor(pending, { manage: true, approve: false }).approve).toBe(false);
  });
  it("offers nothing to change on a coupon that has ended", () => {
    const ended = { ...base, status: "active", state: "expired" } as Coupon;
    const a = actionsFor(ended, { manage: true, approve: true });
    expect([a.pause, a.end, a.edit, a.activate]).toEqual([false, false, false, false]);
  });
  it("lets staff pause, end and lift a hold on a shop's coupon, but not edit, start, copy or delete it", () => {
    const can = { manage: true, approve: true };
    const shop = { ...base, created_via: "seller", status: "draft", state: "draft" } as Coupon;
    const d = actionsFor(shop, can);
    expect([d.edit, d.activate, d.remove, d.duplicate]).toEqual([false, false, false, false]);
    const live = { ...shop, status: "active", state: "active" } as Coupon;
    expect([actionsFor(live, can).pause, actionsFor(live, can).end]).toEqual([true, true]);
    const paused = { ...shop, status: "paused", state: "paused" } as Coupon;
    expect(actionsFor(paused, can).resume).toBe(false); // the shop's own pause is the shop's to undo
    expect(actionsFor({ ...paused, held_by_staff: true } as Coupon, can).resume).toBe(true);
  });
  it("maps unknown errors to a generic one", () => {
    expect(mapCouponsError(new Error("code_taken"))).toBe("code_taken");
    expect(mapCouponsError(new Error("boom"))).toBe("unknown");
  });
});
