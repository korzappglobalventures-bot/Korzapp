import { describe, expect, it } from "vitest";
import { Loader2 } from "lucide-react";
import { humaniseCode, isRawCode, statusAppearance, statusChipText } from "./status-chip";
import { statusMap } from "../../lib/status-map";

describe("statusAppearance", () => {
  it("returns the shared entry for known order statuses", () => {
    expect(statusAppearance("order", "confirmed").token).toBe("success");
    expect(statusAppearance("order", "pending_payment").token).toBe("warning");
    expect(statusAppearance("order", "payment_failed").token).toBe("destructive");
  });
  it("shows a shipment awaiting the seller's confirmation in the warning tone", () => {
    expect(statusAppearance("shipment", "confirmed").token).toBe("warning");
  });
  it("falls back to a neutral entry for an unknown status", () => {
    expect(statusAppearance("order", "nope").token).toBe("muted");
  });
  it("never uses a spinner icon for a status", () => {
    for (const machine of Object.values(statusMap)) {
      for (const entry of Object.values(machine)) expect(entry.icon).not.toBe(Loader2);
    }
  });
});

describe("seller money, ticket and review machines (wave 1b)", () => {
  it("give rejected and paid different looks, and know every status the seller app shows", () => {
    expect(statusAppearance("settlement_request", "rejected").token).toBe("destructive");
    expect(statusAppearance("settlement_request", "completed").token).toBe("success");
    expect(statusAppearance("ticket", "pending_seller").token).toBe("warning");
    expect(statusAppearance("review", "removed").token).toBe("muted");
    expect(statusAppearance("cod_remittance", "settled").token).toBe("success");
    for (const [machine, codes] of [
      [
        "settlement_request",
        ["pending", "approved", "processing", "completed", "rejected", "failed", "cancelled"],
      ],
      [
        "ticket",
        ["open", "pending_customer", "pending_seller", "pending_internal", "resolved", "closed"],
      ],
      ["review", ["pending", "published", "rejected", "removed"]],
      ["cod_remittance", ["open", "partially_netted", "settled"]],
    ] as const) {
      for (const code of codes)
        expect(statusAppearance(machine, code).labelKey).not.toBe("status.unknown");
    }
  });
});

describe("chip words never show a raw code", () => {
  it("detects codes and message keys", () => {
    expect(isRawCode("kyc_pending")).toBe(true);
    expect(isRawCode("status.seller.kyc_pending")).toBe(true);
    expect(isRawCode("")).toBe(true);
    expect(isRawCode("KYC pending")).toBe(false);
    expect(isRawCode("केवाईसी लंबित")).toBe(false);
  });
  it("humanises as a last resort, without dots", () => {
    expect(humaniseCode("kyc_pending")).toBe("Kyc pending");
    expect(humaniseCode("status.seller.on_hold")).toBe("On hold");
  });
  it("prefers the label, then the fallback, then the humanised status", () => {
    expect(statusChipText("paid", "Paid", "Other")).toBe("Paid");
    expect(statusChipText("weird_state", "status.x.weird_state", "Other status")).toBe(
      "Other status",
    );
    expect(statusChipText("pending", "pending", "Other")).toBe("Other");
    expect(statusChipText("weird_state", undefined)).toBe("Weird state");
  });
});
