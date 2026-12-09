/**
 * Validates a post-login redirect target taken from a query string. Only same-origin absolute
 * paths are allowed, so `?next=` can never become an open redirect (docs/RULES.md section 3).
 * Returns `fallback` for anything else: absolute URLs, protocol-relative `//host`, backslash
 * tricks, control characters, or an empty value.
 */
export function safeNextPath(raw: string | null | undefined, fallback: string): string {
  if (!raw || raw.length > 512) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback;
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback;
  try {
    // A path that decodes into something starting `//` or containing a backslash is the same trick.
    const decoded = decodeURIComponent(raw);
    if (decoded.startsWith("//") || decoded.includes("\\")) return fallback;
  } catch {
    return fallback;
  }
  return raw;
}
