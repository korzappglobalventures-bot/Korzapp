// The proxy's catalogue checks (DBSCHEMA C-220, C-221): an unknown /c/{slug}, /shop/{slug} or
// /p/{slug} must answer a real 404. The page cannot do it, because Partial Prefetching serves the
// route's prebuilt shell for an unlisted slug and that fixes the status at 200 before the page runs.
//
// Kept cheap on purpose (docs/RULES.md section 7), and every answer that is not a sure "unknown"
// is `null`, which lets the request through, so the page behaves exactly as without the check.
// - Categories (few): the whole slug list lives in memory, read at most once a minute per server
//   (all waiting requests share one read), plus at most once every 10 seconds on a miss, so a
//   category added by staff a moment ago is not refused and junk slugs cannot hammer the database.
// - Shops and products (many): one lookup per slug through the page's own RPC, so the rule is the
//   page's rule exactly. Answers are remembered per server (known 10 minutes, unknown 1 minute,
//   a failed lookup 10 seconds, at most 5000 slugs per kind), and concurrent asks share one call.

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

export type CatalogKind = "category" | "shop" | "product";
const KIND_BY_SEGMENT: Record<string, CatalogKind> = { c: "category", shop: "shop", p: "product" };

/** The page kind and decoded slug of /c/{slug}, /shop/{slug} or /p/{slug} (with or without /hi); null otherwise. */
export function catalogSlugFromPath(pathname: string): { kind: CatalogKind; slug: string } | null {
  const m = /^(?:\/hi)?\/(c|shop|p)\/([^/]+)\/?$/.exec(pathname);
  const kind = m?.[1] ? KIND_BY_SEGMENT[m[1]] : undefined;
  if (!kind || !m?.[2]) return null;
  try {
    return { kind, slug: decodeURIComponent(m[2]) };
  } catch {
    return null; // malformed escape: let the page answer
  }
}

/** Remembers per-slug lookups (see the header). `lookup` answers true, false (surely unknown) or null. */
export function createLookupGuard(opts: {
  lookup: (slug: string) => Promise<boolean | null>;
  now?: () => number;
  knownTtlMs?: number;
  unknownTtlMs?: number;
  failedTtlMs?: number;
  maxEntries?: number;
}): SlugGuard {
  const now = opts.now ?? Date.now;
  const ttl = {
    known: opts.knownTtlMs ?? 600_000,
    unknown: opts.unknownTtlMs ?? 60_000,
    failed: opts.failedTtlMs ?? 10_000,
  };
  const maxEntries = opts.maxEntries ?? 5000;
  const answers = new Map<string, { value: boolean | null; until: number }>();
  const inFlight = new Map<string, Promise<boolean | null>>();

  function remember(slug: string, value: boolean | null) {
    const kind = value === true ? "known" : value === false ? "unknown" : "failed";
    answers.delete(slug); // re-insert so Map order stays oldest first
    answers.set(slug, { value, until: now() + ttl[kind] });
    while (answers.size > maxEntries) {
      const oldest = answers.keys().next().value;
      if (oldest === undefined) break;
      answers.delete(oldest);
    }
  }

  return {
    isKnown(slug) {
      const hit = answers.get(slug);
      if (hit && hit.until > now()) return Promise.resolve(hit.value);
      let p = inFlight.get(slug);
      if (!p) {
        p = opts
          .lookup(slug)
          .catch(() => null)
          .then((value) => {
            remember(slug, value);
            return value;
          })
          .finally(() => inFlight.delete(slug));
        inFlight.set(slug, p);
      }
      return p;
    },
  };
}

/**
 * Asks one public read RPC whether a slug is visible: true on success, false only when it raises
 * exactly `not_found` (how api.get_shop and api.get_product_by_slug say "unknown or hidden"),
 * null for anything else (timeout, outage, another error), so the page decides.
 */
export function restSlugLookup(
  url: string,
  publishableKey: string,
  rpc: "get_shop" | "get_product_by_slug",
  timeoutMs = 1000,
) {
  return async (slug: string): Promise<boolean | null> => {
    const res = await fetch(`${url}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "content-type": "application/json",
        "content-profile": "api",
        "accept-profile": "api",
      },
      body: JSON.stringify({ p_slug: slug }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (res.ok) {
      await res.body?.cancel(); // only the status matters; do not download the product
      return true;
    }
    const body = (await res.json().catch(() => null)) as { message?: unknown } | null;
    return body?.message === "not_found" ? false : null;
  };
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
