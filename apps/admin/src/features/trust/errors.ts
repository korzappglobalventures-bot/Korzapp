const KNOWN = [
  "forbidden",
  "not_found",
  "note_required",
  "case_exists",
  "invalid_state",
  "stale_version",
  "own_account",
  "invalid_input",
];

/** Keys under "adminTrust.errors". The raw server text is never shown. */
export function trustErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  return KNOWN.includes(code) ? code : "unknown";
}
