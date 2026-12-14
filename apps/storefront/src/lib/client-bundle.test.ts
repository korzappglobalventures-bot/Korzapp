import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Bundle guard (docs/05 section 8.2). `@korza/i18n` imports every namespace of every app (storefront,
// seller, admin: about 60 KB gzip) and `@korza/shared` re-exports zod schemas. A client component
// that reaches the barrels at RUNTIME (not `import type`) ships all of that to every phone, which is
// exactly how the first-load JS reached 330 KB. Client code imports one namespace JSON directly
// (`@korza/i18n/locales/en/search.json`) and the shared helpers it needs through the barrel only
// where `sideEffects: false` lets the bundler drop the rest.
const SRC = resolve(__dirname, "..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

/** Relative imports (and re-exports) of a file, resolved to files under src. */
function localImports(file: string, source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:from|import)\s+["'](\.[^"']*)["']/g)) {
    const base = resolve(dirname(file), m[1]!);
    for (const cand of [
      `${base}.ts`,
      `${base}.tsx`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ]) {
      try {
        statSync(cand);
        out.push(cand);
        break;
      } catch {
        /* try the next candidate */
      }
    }
  }
  return out;
}

/** Every file a "use client" file can pull into the browser, itself included. */
function clientReachable(): Map<string, string> {
  const files = walk(SRC);
  const reached = new Map<string, string>();
  const queue = files.filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8")));
  while (queue.length > 0) {
    const f = queue.pop()!;
    if (reached.has(f)) continue;
    const source = readFileSync(f, "utf8");
    // A server action file stays on the server: the browser only gets a reference to each action.
    if (/^\s*["']use server["']/.test(source)) continue;
    reached.set(f, source);
    queue.push(...localImports(f, source));
  }
  return reached;
}

describe("client bundle", () => {
  const reached = clientReachable();

  it("finds client files to check", () => {
    expect(reached.size).toBeGreaterThan(10);
  });

  it("never imports a runtime value from the @korza/i18n barrel", () => {
    const offenders = [...reached]
      .filter(([, source]) => {
        // Drop type-only specifiers: `import { type Locale }` and `import type { Locale }` are erased.
        return [...source.matchAll(/import\s+([^;]*?)\s+from\s+["']@korza\/i18n["']/g)].some(
          (m) => {
            const clause = m[1]!.trim();
            if (clause.startsWith("type ")) return false;
            const names = clause
              .replace(/[{}]/g, "")
              .split(",")
              .map((n) => n.trim())
              .filter(Boolean);
            return names.some((n) => !n.startsWith("type "));
          },
        );
      })
      .map(([f]) => f.slice(SRC.length + 1));
    expect(offenders, "import one namespace JSON from @korza/i18n/locales/... instead").toEqual([]);
  });
});
