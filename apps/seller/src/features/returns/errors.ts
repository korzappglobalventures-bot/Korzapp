/** Keys under "sellerReturns.errors". Raw server text is never shown. */
export type ReturnsErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "reasonRequired"
  | "notFound"
  | "invalidState"
  | "busy"
  | "photoInvalid"
  | "codeNotIssued"
  | "imageType"
  | "unknown";

export function mapReturnsError(error: unknown): ReturnsErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "reason_required":
      return "reasonRequired";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "photo_invalid":
      return "photoInvalid";
    case "code_not_issued":
      return "codeNotIssued";
  }
  if (/lock timeout|could not obtain lock|deadlock/i.test(m)) return "busy";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
