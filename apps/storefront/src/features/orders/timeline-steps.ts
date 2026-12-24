import type { StepState } from "./tracking-api";

/**
 * Closes gaps in a shipment's progress (backlog storefront-buy-help-3). The server marks a step done only when its event
 * was recorded, and the first step without one "current" (migration 0059); when an event is missing (the test courier walk
 * skipped "Accepted" and "Packed"), that would read "Next up" and "Not yet" ABOVE steps that are dated and done. A
 * shipment cannot be delivered without having been packed, so every step before the last done one is done too (no date:
 * it was not recorded), and no earlier step is ever "current".
 */
export function closeStepGaps<S extends { state: StepState; at: string | null }>(steps: S[]): S[] {
  let lastDone = -1;
  steps.forEach((s, i) => {
    if (s.state === "done") lastDone = i;
  });
  if (lastDone < 0) return steps;
  return steps.map((s, i) =>
    i < lastDone && s.state !== "done" ? { ...s, state: "done", at: null } : s,
  );
}
