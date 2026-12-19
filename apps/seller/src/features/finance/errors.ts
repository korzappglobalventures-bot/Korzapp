/** Keys under "finance.errors". Raw server text is never shown. */
export type FinanceErrorKey =
  | "network"
  | "notFound"
  | "forbidden"
  | "invalid"
  | "invalidState"
  | "requestOpen"
  | "exceedsAvailable"
  | "bankNotVerified"
  | "bankChangePending"
  | "notActive"
  | "routeManaged"
  | "devOnly"
  | "unknown";

export function mapFinanceError(error: unknown): FinanceErrorKey {
  switch (error instanceof Error ? error.message : "") {
    case "not_found":
      return "notFound";
    case "forbidden":
      return "forbidden";
    case "invalid_input":
    case "seller_selection_required":
      return "invalid";
    case "invalid_state":
      return "invalidState";
    case "request_open":
      return "requestOpen";
    case "exceeds_available":
      return "exceedsAvailable";
    case "bank_change_pending":
      return "bankChangePending";
    case "bank_not_verified":
      return "bankNotVerified";
    case "seller_not_active":
      return "notActive";
    case "route_managed":
      return "routeManaged";
    case "dev_only":
      return "devOnly";
  }
  return /fetch|network|load failed|timeout/i.test(error instanceof Error ? error.message : "")
    ? "network"
    : "unknown";
}
