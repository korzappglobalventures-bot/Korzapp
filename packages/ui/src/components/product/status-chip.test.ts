import { describe, expect, it } from "vitest";
import { statusAppearance } from "./status-chip";

describe("statusAppearance", () => {
  it("returns the shared entry for known order statuses", () => {
    expect(statusAppearance("order", "confirmed").token).toBe("success");
    expect(statusAppearance("order", "pending_payment").token).toBe("warning");
    expect(statusAppearance("order", "payment_failed").token).toBe("destructive");
  });
  it("falls back to a neutral entry for an unknown status", () => {
    expect(statusAppearance("order", "nope").token).toBe("muted");
  });
});
