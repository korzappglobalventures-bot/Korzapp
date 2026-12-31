/** Turns the server's machine code into a message key under adminSubscriptions.errors. Raw server text is never shown. */
export function mapSubscriptionsError(
  error: unknown,
):
  | "network"
  | "forbidden"
  | "conflict"
  | "invalid"
  | "notFound"
  | "state"
  | "makerChecker"
  | "duplicate"
  | "unknown" {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "stale_version":
      return "conflict";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "state";
    case "maker_checker":
      return "makerChecker";
    case "duplicate_reference":
      return "duplicate";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
