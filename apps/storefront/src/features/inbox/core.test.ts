import { describe, expect, it } from "vitest";
import { hrefFor, openHref, parseCursor, parseOpen, sentence } from "./core";

const ID = "5a22ef3e-aa1c-47a0-86e0-31da7126073f";

describe("parseCursor", () => {
  it("takes a well-formed cursor", () => {
    const c = { created_at: "2026-12-24T13:08:07.470542+00:00", id: ID };
    expect(parseCursor(JSON.stringify(c))).toEqual(c);
  });
  it.each([
    undefined,
    "",
    "not json",
    "null",
    "[]",
    JSON.stringify({ created_at: "x", id: ID }),
    JSON.stringify({ created_at: "2026-12-24T13:08:07+00:00", id: "nope" }),
    "x".repeat(300),
  ])("ignores %s (first page)", (raw) => {
    expect(parseCursor(raw as string | undefined)).toBeNull();
  });
});

describe("sentence", () => {
  it("maps each order and ticket kind to its key with the right values", () => {
    expect(sentence({ kind: "order_packed", params: { order_no: "42", shop: "Asha" } })).toEqual({
      key: "msgOrderPacked",
      values: { orderNo: "42", shop: "Asha", ticketNo: "", code: "" },
    });
    expect(sentence({ kind: "ticket_reply", params: { ticket_no: "T-9" } }).key).toBe(
      "msgTicketReply",
    );
    expect(sentence({ kind: "order_cancelled", params: { order_no: "1" } }).key).toBe(
      "msgOrderCancelled",
    );
  });
  it("maps every return status the database writes, and falls back for an unknown one", () => {
    const keys = [
      "pickup_scheduled",
      "dropoff_pending",
      "pickup_rejected",
      "return_picked_up",
      "qc_passed",
      "qc_failed_claim",
      "refunded",
      "refund_denied",
    ].map((status) => sentence({ kind: "return_update", params: { status, code: "R1" } }).key);
    expect(keys).toEqual([
      "msgReturnAccepted",
      "msgReturnAccepted",
      "msgReturnRejected",
      "msgReturnPickedUp",
      "msgReturnPassed",
      "msgReturnFailed",
      "msgReturnRefunded",
      "msgReturnDenied",
    ]);
    expect(sentence({ kind: "return_update", params: { status: "weird" } }).key).toBe(
      "msgFallback",
    );
  });
});

describe("hrefFor", () => {
  it("leads each entity to its own page", () => {
    expect(hrefFor({ entityType: "order", entityId: ID })).toBe(`/orders/${ID}`);
    expect(hrefFor({ entityType: "return", entityId: ID })).toBe(`/account/returns/${ID}`);
    expect(hrefFor({ entityType: "ticket", entityId: ID })).toBe(`/help/tickets/${ID}`);
  });
});

describe("openHref / parseOpen", () => {
  const unread = { id: ID, read: false, entityType: "order" as const, entityId: ID };
  it("routes an unread line through the open route and a read line straight to its page", () => {
    expect(openHref(unread)).toBe(`/account/inbox/open?id=${ID}&t=order&e=${ID}`);
    expect(openHref({ ...unread, read: true })).toBe(`/orders/${ID}`);
  });
  it("rebuilds the destination from a validated kind and uuid", () => {
    expect(parseOpen({ id: ID, t: "return", e: ID })).toEqual({
      id: ID,
      to: `/account/returns/${ID}`,
    });
  });
  it.each([
    { id: "x", t: "order", e: ID },
    { id: ID, t: "https://evil.example", e: ID },
    { id: ID, t: "order", e: "../admin" },
    { id: null, t: null, e: null },
  ])("refuses a malformed query %#", (q) => {
    expect(parseOpen(q)).toBeNull();
  });
});
