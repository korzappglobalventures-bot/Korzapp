/** Turns the server's machine code into a message key under adminCancellationFees.errors. Raw server text is never shown. */
export function mapFeesError(
  error: unknown,
): "forbidden" | "invalid" | "notFound" | "state" | "unknown" {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "state";
    default:
      return "unknown";
  }
}
