export type StepKey = "submitted" | "inReview" | "decision";
export type StepState = "done" | "current" | "todo" | "failed";
/** The words of a step: its usual name, or the name that fits the status (a draft is still to be submitted, a refusal is not approved). */
export type StepLabel = StepKey | "submitNow" | "notApproved" | "closed";

/**
 * The three-step tracker for a seller status (PRD seller machine, DBSCHEMA C-40).
 * applied (a draft) has not been submitted: its first step reads "Submit your application", not "Submitted".
 * kyc_pending and kyc_info_needed are in review. rejected and closed end at the decision with a stop mark and say so;
 * every other status has a positive decision.
 */
export function trackerSteps(
  status: string,
): { key: StepKey; state: StepState; label: StepLabel }[] {
  if (status === "applied") {
    return [
      { key: "submitted", state: "current", label: "submitNow" },
      { key: "inReview", state: "todo", label: "inReview" },
      { key: "decision", state: "todo", label: "decision" },
    ];
  }
  if (status === "kyc_pending" || status === "kyc_info_needed") {
    return [
      { key: "submitted", state: "done", label: "submitted" },
      { key: "inReview", state: "current", label: "inReview" },
      { key: "decision", state: "todo", label: "decision" },
    ];
  }
  const refused = status === "rejected" || status === "closed";
  return [
    { key: "submitted", state: "done", label: "submitted" },
    { key: "inReview", state: "done", label: "inReview" },
    {
      key: "decision",
      state: refused ? "failed" : "done",
      label: status === "rejected" ? "notApproved" : status === "closed" ? "closed" : "decision",
    },
  ];
}
