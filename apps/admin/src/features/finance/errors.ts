/** Keys under "adminFinance.errors". Raw server text is never shown. */
export type FinanceErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "invalidState"
  | "stale"
  | "makerChecker"
  | "duplicate"
  | "exceeds"
  | "bankNotVerified"
  | "destinationMissing"
  | "bankChangePending"
  | "routeManaged"
  | "devOnly"
  | "confirmRequired"
  | "duplicateAccount"
  | "requestOpen"
  | "fileType"
  | "fileSize"
  | "conflict"
  | "unknown";

export function mapFinanceError(error: unknown): FinanceErrorKey {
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
    case "stale_version":
      return "stale";
    case "maker_checker":
      return "makerChecker";
    case "duplicate_reference":
      return "duplicate";
    case "exceeds_available":
    case "exceeds_outstanding":
      return "exceeds";
    case "route_managed":
      return "routeManaged";
    case "dev_only":
      return "devOnly";
    case "confirm_required":
      return "confirmRequired";
    case "request_open":
      return "requestOpen";
    case "duplicate_account":
      return "duplicateAccount";
    case "bank_change_pending":
      return "bankChangePending";
    case "file_type":
      return "fileType";
    case "file_size":
      return "fileSize";
    case "destination_missing":
      return "destinationMissing";
    case "bank_not_verified":
      return "bankNotVerified";
    case "idempotency_conflict":
      return "conflict";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
