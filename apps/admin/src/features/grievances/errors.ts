/** Keys under "adminGrievance.errors". Raw server text is never shown. */
export type GrievanceErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "stale"
  | "illegal"
  | "reason"
  | "closed"
  | "unknown";

export function mapGrievanceError(error: unknown): GrievanceErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "stale_version":
      return "stale";
    case "illegal_transition":
      return "illegal";
    case "reason_required":
      return "reason";
    case "grievance_closed":
      return "closed";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
