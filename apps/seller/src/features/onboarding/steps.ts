export type StepKey = "submitted" | "inReview" | "decision";
export type StepState = "done" | "current" | "todo";

/**
 * The three-step tracker for a seller status (PRD seller machine, DBSCHEMA C-40).
 * applied (a draft) has not been submitted; kyc_pending and kyc_info_needed are in review; everything else has a decision.
 */
export function trackerSteps(status: string): { key: StepKey; state: StepState }[] {
  const states: [StepState, StepState, StepState] =
    status === "applied"
      ? ["current", "todo", "todo"]
      : status === "kyc_pending" || status === "kyc_info_needed"
        ? ["done", "current", "todo"]
        : ["done", "done", "done"];
  return [
    { key: "submitted", state: states[0] },
    { key: "inReview", state: states[1] },
    { key: "decision", state: states[2] },
  ];
}
