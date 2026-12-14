/** Keys under "adminDeliveryExceptions.errors". Raw server text is never shown. */
export type ExceptionErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "invalidState"
  | "modeNotSupported"
  | "unknown";

export function mapExceptionError(error: unknown): ExceptionErrorKey {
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
      return "invalidState";
    case "mode_not_supported":
      return "modeNotSupported";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
