import { LogoError } from "./logo";

/** Keys under "store.saveErrors". Raw server and provider text is never shown. */
export type SaveErrorKey =
  | "stale"
  | "forbidden"
  | "notEditable"
  | "invalid"
  | "network"
  | "logoFailed"
  | "logoType"
  | "unknown";

export function mapSaveError(error: unknown): SaveErrorKey {
  if (error instanceof LogoError) return error.message === "type" ? "logoType" : "logoFailed";
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "stale_version":
      return "stale";
    case "forbidden":
    case "not_found": // another seller's store looks the same as a missing one; nobody here should reach it
      return "forbidden";
    case "seller_not_editable":
      return "notEditable";
    case "invalid_input":
      return "invalid";
  }
  // The browser reports a dropped connection as "Failed to fetch" / "Load failed" / "NetworkError".
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
