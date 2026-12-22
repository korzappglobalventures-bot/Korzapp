// The proxy's category check (DBSCHEMA C-220): an unknown /c/{slug} must answer a real 404. The
// page cannot do it, because Partial Prefetching serves the route's prebuilt shell for an unlisted
// slug and that fixes the status at 200 before the page runs.
//
// Kept cheap on purpose (docs/RULES.md section 7): the slug list lives in memory and is read at
// most once a minute per server (all waiting requests share one read), plus at most once every 10
// seconds on a miss, so a category added by staff a moment ago is not refused and a stream of junk
// slugs cannot hammer the database. Any failure answers `null` (unknown), and the proxy then lets
// the request through, so the page behaves exactly as it did without the check.

export type SlugGuard = { isKnown(slug: string): Promise<boolean | null> };

export function createSlugGuard(opts: {
  fetchSlugs: () => Promise<string[]>;
  now?: () => number;
  ttlMs?: number;
  missRefreshMs?: number;
}): SlugGuard {
  const now = opts.now ?? Date.now;
  const ttlMs = opts.ttlMs ?? 60_000;
  const missRefreshMs = opts.missRefreshMs ?? 10_000;
  let slugs: Set<string> | null = null;
  let readAt = -Infinity; // when the list in memory was read
  let triedAt = -Infinity; // when the last read started, success or not
  let inFlight: Promise<void> | null = null;

  function refresh(): Promise<void> {
    if (!inFlight) {
      triedAt = now();
      inFlight = opts
        .fetchSlugs()
        .then((list) => {
          slugs = new Set(list);
          readAt = now();
        })
        .catch(() => {
          // Keep the older list, if any; the next read waits missRefreshMs (triedAt).
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  return {
    async isKnown(slug) {
      const t = now();
      // Every read, success or failure, is at least missRefreshMs apart; a read already running is joined.
      const mayRead = inFlight !== null || t - triedAt >= missRefreshMs;
      const stale = slugs === null || t - readAt >= ttlMs;
      if (mayRead && (stale || !slugs?.has(slug))) await refresh();
      return slugs ? slugs.has(slug) : null;
    },
  };
}

/** The slug in /c/{slug} or /hi/c/{slug}, decoded; null for any other path. */
export function categorySlugFromPath(pathname: string): string | null {
  const m = /^(?:\/hi)?\/c\/([^/]+)\/?$/.exec(pathname);
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null; // malformed escape: let the page answer
  }
}

/** Reads the public category list over REST (the same RPC the category page uses), with a timeout. */
export function restCategorySlugs(url: string, publishableKey: string, timeoutMs = 1500) {
  return async (): Promise<string[]> => {
    const res = await fetch(`${url}/rest/v1/rpc/list_categories`, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "content-type": "application/json",
        "content-profile": "api",
        "accept-profile": "api",
      },
      body: "{}",
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`list_categories ${res.status}`);
    const body = (await res.json()) as { categories?: { slug?: unknown }[] };
    if (!Array.isArray(body.categories)) throw new Error("list_categories: unexpected shape");
    return body.categories.flatMap((c) => (typeof c.slug === "string" ? [c.slug] : []));
  };
}
