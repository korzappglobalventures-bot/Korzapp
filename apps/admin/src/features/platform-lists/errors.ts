/** One stable key under wave3AdminCatalog.platformLists.errors for every code these desks can raise. */
export function listErrorKey(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (["date_taken", "band_overlap", "list_limit", "invalid_input", "not_found"].includes(m)) {
    return m === "invalid_input" ? "invalid" : m === "not_found" ? "notFound" : m;
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
