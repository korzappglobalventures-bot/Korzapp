import { describe, expect, it } from "vitest";
import { closeStepGaps } from "./timeline-steps";

const s = (key: string, state: "done" | "current" | "pending", at: string | null = null) => ({
  key,
  state,
  at,
});

describe("closeStepGaps", () => {
  it("marks steps before the last done one as done, without a date", () => {
    const out = closeStepGaps([
      s("placed", "done", "t1"),
      s("seller_accepted", "current"),
      s("packed", "pending"),
      s("shipped", "done", "t2"),
      s("delivered", "done", "t3"),
    ]);
    expect(out.map((x) => [x.key, x.state, x.at])).toEqual([
      ["placed", "done", "t1"],
      ["seller_accepted", "done", null],
      ["packed", "done", null],
      ["shipped", "done", "t2"],
      ["delivered", "done", "t3"],
    ]);
  });

  it("leaves a normal progress alone", () => {
    const steps = [s("placed", "done", "t1"), s("packed", "current"), s("delivered", "pending")];
    expect(closeStepGaps(steps)).toEqual(steps);
  });

  it("leaves a shipment with nothing done alone", () => {
    const steps = [s("placed", "current"), s("delivered", "pending")];
    expect(closeStepGaps(steps)).toEqual(steps);
  });
});
