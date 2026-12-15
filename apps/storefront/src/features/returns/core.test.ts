import { describe, expect, it } from "vitest";
import {
  allowedKinds,
  buildInput,
  checkRequest,
  errorKey,
  fitWithin,
  hasDeliveredShipment,
  lineState,
  newRequestKey,
  parseCursor,
  photoPath,
  photosNeeded,
  reasonText,
  reasonsFor,
  statusKey,
  validateInput,
} from "./core";
import type { EligibleLine, ReturnReason } from "./types";

const A = "a0000000-0000-4000-8000-000000000001";
const B = "a0000000-0000-4000-8000-000000000002";
const SHIP = "b0000000-0000-4000-8000-000000000001";
const UID = "c0000000-0000-4000-8000-000000000001";

const line = (over: Partial<EligibleLine> = {}): EligibleLine => ({
  orderItemId: A,
  title: "Clay pot",
  qtyDelivered: 3,
  qtyAvailable: 2,
  windowEndsAt: null,
  blockedChangeOfMind: null,
  blockedFault: null,
  ...over,
});
const reasons: ReturnReason[] = [
  { code: "damaged", kind: "fault", en: "Damaged", hi: "टूटा हुआ" },
  { code: "changed_mind", kind: "change_of_mind", en: "Changed my mind", hi: "" },
];

describe("lineState and allowedKinds", () => {
  it("opens a line that can be returned for both kinds", () => {
    expect(lineState(line())).toEqual({ kind: "open", both: true });
    expect(allowedKinds(line())).toEqual(["fault", "change_of_mind"]);
  });
  it("opens a line that is only open for a fault, and offers only fault reasons", () => {
    const l = line({ blockedChangeOfMind: "non_returnable" });
    expect(lineState(l)).toEqual({ kind: "open", both: false });
    expect(reasonsFor(l, reasons).map((r) => r.code)).toEqual(["damaged"]);
  });
  it("says a fully requested line is taken, whatever the window says", () => {
    expect(lineState(line({ qtyAvailable: 0 }))).toEqual({ kind: "taken" });
    expect(allowedKinds(line({ qtyAvailable: 0 }))).toEqual([]);
  });
  it("blocks a line with the reason in a code the screen translates", () => {
    for (const code of ["not_delivered", "no_window", "window_closed"] as const) {
      expect(lineState(line({ blockedChangeOfMind: code, blockedFault: code }))).toEqual({
        kind: "blocked",
        code,
      });
    }
  });
});

describe("photosNeeded", () => {
  const faultOnly = [{ orderItemId: A, qty: 1, reasonCode: "damaged" }];
  const mindOnly = [{ orderItemId: A, qty: 1, reasonCode: "changed_mind" }];
  it("follows the rule the API returned", () => {
    expect(photosNeeded("always", mindOnly, reasons)).toBe(true);
    expect(photosNeeded("never", faultOnly, reasons)).toBe(false);
    expect(photosNeeded("faults", faultOnly, reasons)).toBe(true);
    expect(photosNeeded("faults", mindOnly, reasons)).toBe(false);
  });
});

describe("checkRequest", () => {
  const base = {
    lines: [
      line(),
      line({ orderItemId: B, qtyAvailable: 1, blockedChangeOfMind: "non_returnable" }),
    ],
    reasons,
    rule: "faults" as const,
    note: "",
    photoCount: 0,
    choice: "pickup" as const,
  };
  it("accepts a change-of-mind request with no photos under the faults rule", () => {
    expect(
      checkRequest({ ...base, chosen: [{ orderItemId: A, qty: 2, reasonCode: "changed_mind" }] }),
    ).toEqual({ ok: true });
  });
  it("needs a photo for a fault, then accepts one", () => {
    const chosen = [{ orderItemId: A, qty: 1, reasonCode: "damaged" }];
    expect(checkRequest({ ...base, chosen })).toEqual({ ok: false, code: "photos_required" });
    expect(checkRequest({ ...base, chosen, photoCount: 1 })).toEqual({ ok: true });
  });
  it("refuses nothing chosen, no way back, no reason", () => {
    expect(checkRequest({ ...base, chosen: [] })).toEqual({ ok: false, code: "no_item_chosen" });
    const chosen = [{ orderItemId: A, qty: 1, reasonCode: "damaged" }];
    expect(checkRequest({ ...base, chosen, choice: "", photoCount: 1 })).toEqual({
      ok: false,
      code: "no_choice",
    });
    expect(checkRequest({ ...base, chosen: [{ orderItemId: A, qty: 1, reasonCode: "" }] })).toEqual(
      { ok: false, code: "no_reason" },
    );
  });
  it("caps the quantity at what is left", () => {
    expect(
      checkRequest({
        ...base,
        chosen: [{ orderItemId: A, qty: 3, reasonCode: "damaged" }],
        photoCount: 1,
      }),
    ).toEqual({ ok: false, code: "quantity_exceeded" });
  });
  it("names the block when the reason kind is not allowed for the line", () => {
    expect(
      checkRequest({ ...base, chosen: [{ orderItemId: B, qty: 1, reasonCode: "changed_mind" }] }),
    ).toEqual({ ok: false, code: "non_returnable" });
  });
  it("refuses a repeated line, an unknown line and a long note", () => {
    const c = { orderItemId: A, qty: 1, reasonCode: "changed_mind" };
    expect(checkRequest({ ...base, chosen: [c, c] })).toEqual({ ok: false, code: "item_invalid" });
    expect(checkRequest({ ...base, chosen: [{ ...c, orderItemId: SHIP }] })).toEqual({
      ok: false,
      code: "item_invalid",
    });
    expect(checkRequest({ ...base, chosen: [c], note: "x".repeat(501) })).toEqual({
      ok: false,
      code: "invalid_input",
    });
  });
});

describe("request key", () => {
  it("is within the 8 to 80 characters the API wants, and differs per form", () => {
    const k = newRequestKey();
    expect(k.length).toBeGreaterThanOrEqual(8);
    expect(k.length).toBeLessThanOrEqual(80);
    expect(newRequestKey()).not.toBe(k);
  });
});

describe("buildInput and validateInput", () => {
  const photo = photoPath(UID, "d0000000-0000-4000-8000-000000000001");
  const input = buildInput({
    shipmentId: SHIP,
    chosen: [{ orderItemId: A, qty: 1, reasonCode: "damaged" }],
    choice: "dropoff",
    note: "  cracked  ",
    photos: [photo],
    key: newRequestKey(),
  });
  it("trims the note and keeps the shape the action expects", () => {
    expect(input.note).toBe("cracked");
    expect(validateInput(input)).toBe(true);
  });
  it("rejects a bad shipment, key, choice, photo name or empty lines", () => {
    expect(validateInput({ ...input, shipmentId: "x" })).toBe(false);
    expect(validateInput({ ...input, key: "short" })).toBe(false);
    expect(validateInput({ ...input, choice: "x" as never })).toBe(false);
    expect(validateInput({ ...input, photos: ["customers/x/returns/y.webp"] })).toBe(false);
    expect(validateInput({ ...input, lines: [] })).toBe(false);
    expect(validateInput({ ...input, note: "x".repeat(501) })).toBe(false);
    expect(validateInput({ ...input, photos: Array(6).fill(photo) })).toBe(false);
  });
});

describe("words and helpers", () => {
  it("maps every known API error and falls back to generic", () => {
    expect(errorKey("form", "window_closed")).toBe("form.errors.window_closed");
    expect(errorKey("form", "photos_required")).toBe("form.errors.photos_required");
    expect(errorKey("form", "boom")).toBe("form.errors.generic");
    expect(errorKey("cancel", "invalid_state")).toBe("cancel.errors.invalid_state");
    expect(errorKey("cancel", "window_closed")).toBe("cancel.errors.generic");
  });
  it("never breaks on a new status", () => {
    expect(statusKey("return_requested")).toBe("return_requested");
    expect(statusKey("something_new")).toBe("unknown");
  });
  it("picks the Hindi reason when there is one", () => {
    expect(reasonText(reasons[0]!, "hi")).toBe("टूटा हुआ");
    expect(reasonText(reasons[1]!, "hi")).toBe("Changed my mind");
    expect(reasonText(reasons[0]!, "en")).toBe("Damaged");
  });
  it("knows a delivered shipment", () => {
    expect(hasDeliveredShipment([{ status: "packed" }])).toBe(false);
    expect(hasDeliveredShipment([{ status: "packed" }, { status: "delivered" }])).toBe(true);
    expect(hasDeliveredShipment([{ status: "picked_up_by_customer" }])).toBe(true);
  });
  it("builds the only photo path the bucket accepts", () => {
    expect(photoPath(UID, A)).toBe(`customers/${UID}/returns/${A}.webp`);
  });
  it("shrinks within the longest side and never enlarges", () => {
    expect(fitWithin(3200, 1600, 1600)).toEqual({ width: 1600, height: 800 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it("ignores a malformed list cursor", () => {
    expect(parseCursor(undefined)).toBeNull();
    expect(parseCursor("{bad")).toBeNull();
    expect(parseCursor(JSON.stringify({ at: "nope", id: A }))).toBeNull();
    expect(parseCursor(JSON.stringify({ at: "2026-12-01T10:00:00Z", id: A }))).toEqual({
      at: "2026-12-01T10:00:00Z",
      id: A,
    });
  });
});
