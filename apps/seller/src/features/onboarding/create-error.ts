/** Keys under "onboarding.create.saveErrors". Raw server and provider text is never shown. */
export type CreateErrorKey =
  "network" | "forbidden" | "alreadyHasStore" | "unavailable" | "invalid" | "unknown";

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
  }
  // The RPC arrives with migration 0048; until then PostgREST says the function is not in the schema cache.
  if (/could not find the function|PGRST202/i.test(message)) return "unavailable";
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
