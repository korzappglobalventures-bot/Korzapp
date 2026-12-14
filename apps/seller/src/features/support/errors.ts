/** Keys under "sellerSupport.errors". Raw server text is never shown. */
export type SupportErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "closed"
  | "profileRequired"
  | "conflict"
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
    case "profile_required":
      return "profileRequired";
    case "idempotency_conflict":
      return "conflict";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
