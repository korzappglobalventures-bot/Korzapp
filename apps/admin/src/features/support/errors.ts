/** Keys under "adminSupport.errors". Raw server text is never shown. */
export type SupportErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "closed"
  | "transition"
  | "notAssignee"
  | "unknown";

export function mapSupportError(error: unknown): SupportErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "ticket_closed":
      return "closed";
    case "invalid_transition":
      return "transition";
    case "not_assignee":
      return "notAssignee";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
