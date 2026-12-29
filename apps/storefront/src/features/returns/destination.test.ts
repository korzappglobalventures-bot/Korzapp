import { describe, expect, it } from "vitest";
import {
  checkDestination,
  destinationErrorKey,
  maskedTail,
  normaliseAccount,
  parseDestination,
} from "./destination";

describe("parseDestination", () => {
  it("reads a needed destination", () => {
    expect(
      parseDestination({ applies: true, state: "needed", can_set: true, changes_left: 5 }),
    ).toEqual({
      applies: true,
      state: "needed",
      canSet: true,
      kind: null,
      last4: null,
      ifsc: null,
      holderName: null,
      changesLeft: 5,
      refund: null,
    });
  });
  it("reads a saved bank account", () => {
    const d = parseDestination({
      applies: true,
      state: "saved",
      can_set: false,
      kind: "bank",
      last4: "9012",
      ifsc: "SBIN0001234",
      holder_name: "Ravi Kumar",
      changes_left: 0,
    });
    expect(d).toMatchObject({
      applies: true,
      kind: "bank",
      last4: "9012",
      holderName: "Ravi Kumar",
    });
  });
  it("reads the stage of the refund and ignores an unknown one", () => {
    const base = { applies: true, state: "saved", can_set: true };
    expect(
      parseDestination({
        ...base,
        refund: {
          stage: "sent",
          amount_paise: 40000,
          method: "upi",
          transfer_date: "2026-12-29",
          utr: "UTR123456",
        },
      }),
    ).toMatchObject({
      refund: {
        stage: "sent",
        amountPaise: 40000,
        method: "upi",
        transferDate: "2026-12-29",
        utr: "UTR123456",
      },
    });
    expect(parseDestination({ ...base, refund: { stage: "with_us" } })).toMatchObject({
      refund: { stage: "with_us", amountPaise: null, utr: null },
    });
    expect(parseDestination({ ...base, refund: { stage: "mystery" } })).toMatchObject({
      refund: null,
    });
    expect(parseDestination({ ...base, refund: "x" })).toMatchObject({ refund: null });
  });
  it("treats anything unexpected as not applying, so no form is shown on a guess", () => {
    for (const v of [
      null,
      undefined,
      "x",
      [],
      {},
      { applies: false },
      { applies: true },
      { applies: true, state: "mystery" },
    ])
      expect(parseDestination(v)).toEqual({ applies: false });
  });
  it("never grants can_set on anything but true", () => {
    const d = parseDestination({ applies: true, state: "needed", can_set: "true" });
    expect(d).toMatchObject({ canSet: false });
  });
});

describe("checkDestination", () => {
  const upi = { kind: "upi" as const, ifsc: "", holderName: "" };
  const bank = { kind: "bank" as const };
  it("accepts a UPI id typed twice and normalises it", () => {
    expect(
      checkDestination({ ...upi, value: " Ravi.K@OkHDFC ", valueAgain: "ravi.k@okhdfc" }),
    ).toEqual({
      ok: true,
      value: "ravi.k@okhdfc",
      ifsc: null,
      holderName: null,
    });
  });
  it("refuses a UPI id that does not look right or does not match", () => {
    expect(checkDestination({ ...upi, value: "ravi", valueAgain: "ravi" })).toEqual({
      ok: false,
      code: "invalid_upi",
    });
    expect(checkDestination({ ...upi, value: "a@b", valueAgain: "a@b" })).toMatchObject({
      ok: false,
    });
    expect(checkDestination({ ...upi, value: "ravi@okhdfc", valueAgain: "ravi@oksbi" })).toEqual({
      ok: false,
      code: "mismatch",
    });
  });
  it("accepts a bank account with IFSC and name", () => {
    expect(
      checkDestination({
        ...bank,
        value: "1234 5678-9012",
        valueAgain: "123456789012",
        ifsc: " sbin0001234",
        holderName: "  Ravi   Kumar ",
      }),
    ).toEqual({ ok: true, value: "123456789012", ifsc: "SBIN0001234", holderName: "Ravi Kumar" });
  });
  it("names the first thing wrong with a bank account", () => {
    const ok = {
      ...bank,
      value: "123456789012",
      valueAgain: "123456789012",
      ifsc: "SBIN0001234",
      holderName: "Ravi",
    };
    expect(checkDestination({ ...ok, holderName: "R" })).toEqual({
      ok: false,
      code: "invalid_name",
    });
    expect(checkDestination({ ...ok, value: "12ab", valueAgain: "12ab" })).toEqual({
      ok: false,
      code: "invalid_account",
    });
    expect(checkDestination({ ...ok, valueAgain: "123456789013" })).toEqual({
      ok: false,
      code: "mismatch",
    });
    expect(checkDestination({ ...ok, ifsc: "SBIN1001234" })).toEqual({
      ok: false,
      code: "invalid_ifsc",
    });
  });
  it("normalises account numbers", () => {
    expect(normaliseAccount(" 12 34-56 ")).toBe("123456");
  });
});

describe("display and errors", () => {
  it("shows at most the last four characters", () => {
    expect(maskedTail("9012")).toBe("••••9012");
  });
  it("maps a known code to its words and an unknown one to the generic message", () => {
    expect(destinationErrorKey("mismatch")).toBe("destination.errors.mismatch");
    expect(destinationErrorKey("too_many_changes")).toBe("destination.errors.too_many_changes");
    expect(destinationErrorKey("something_new")).toBe("destination.errors.generic");
  });
});
