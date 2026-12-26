/** Keys under "onboarding.create.saveErrors". Raw server and provider text is never shown. */
export type CreateErrorKey =
  | "network"
  | "forbidden"
  | "alreadyHasStore"
  | "unavailable"
  | "invalid"
  | "locationNotServed"
  | "unknown";

export function mapCreateError(error: unknown): CreateErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "already_exists":
    case "already_has_store":
      return "alreadyHasStore";
    case "invalid_input":
      return "invalid";
    case "location_not_served":
      return "locationNotServed";
  }
  // The RPC arrives with migration 0048; until then PostgREST says the function is not in the schema cache.
  if (/could not find the function|PGRST202/i.test(message)) return "unavailable";
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

/** Keys under "onboarding.actions.errors" for the details, upload and submit actions. */
export type ActionErrorKey =
  | "network"
  | "notEditable"
  | "stale"
  | "incomplete"
  | "invalid"
  | "duplicateGstin"
  | "notFound"
  | "fileType"
  | "fileSize"
  | "panInvalid"
  | "accountInvalid"
  | "locationNotServed"
  | "unavailable"
  | "unknown";

export function mapActionError(error: unknown): ActionErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "not_editable":
      return "notEditable";
    case "stale_version":
      return "stale";
    case "incomplete":
      return "incomplete";
    case "invalid_input":
      return "invalid";
    case "location_not_served":
      return "locationNotServed";
    case "invalid_account_number":
      return "accountInvalid";
    case "invalid_pan":
      return "panInvalid";
    case "duplicate_gstin":
      return "duplicateGstin";
    case "not_found":
      return "notFound";
    case "file_type":
      return "fileType";
    case "file_size":
      return "fileSize";
    case "server_misconfigured":
    case "encrypt_failed":
      return "unavailable";
    case "network":
      return "network";
  }
  if (/could not find the function|PGRST202/i.test(message)) return "unavailable";
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
