/** Keys under "adminCms.errors". Raw server text is never shown. */
export type CmsErrorKey =
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "stale"
  | "tooManyActive"
  | "full"
  | "unavailable"
  | "incomplete"
  | "upload"
  | "unknown";

export function mapCmsError(error: unknown): CmsErrorKey {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "stale_version":
      return "stale";
    case "too_many_active":
      return "tooManyActive";
    case "collection_full":
      return "full";
    case "product_unavailable":
      return "unavailable";
    case "banner_incomplete":
      return "incomplete";
    case "upload":
      return "upload";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
