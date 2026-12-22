import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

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

/** Every file the given (default: every "use client") files can pull into the browser, themselves included. */
function clientReachable(entries?: string[]): Map<string, string> {
  const files = walk(SRC);
  const reached = new Map<string, string>();
  const queue =
    entries ?? files.filter((f) => /^\s*["']use client["']/.test(readFileSync(f, "utf8")));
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

  // catalog-t and search-t import the namespace in BOTH languages plus next-intl's translator and
  // ICU parser (about 20 KB gzip). Client code gets its words as props from a server component.
  it("never reaches catalog-t or search-t", () => {
    const offenders = [...reached.keys()]
      .filter((f) => /features[\\/](catalog[\\/]catalog-t|search[\\/]search-t)\.ts$/.test(f))
      .map((f) => f.slice(SRC.length + 1));
    expect(offenders, "pass the strings from the server (see header-strings.ts)").toEqual([]);
  });

  // The client parts of the chrome every page carries. If one of them reaches next-intl, its
  // formatter and parser (about 13 KB gzip) are back in every page's first load (05 section 8.2).
  it("keeps next-intl out of the client chrome of every page", () => {
    const chrome = [
      "features/pwa/install-banner.tsx",
      "features/pwa/pwa-register.tsx",
      "features/search/search-box.tsx",
      "features/search/header-pincode.tsx",
      "features/catalog/status-views.tsx",
      "app/[locale]/(shop)/error.tsx",
    ].map((p) => join(SRC, p));
    const offenders = [...clientReachable(chrome)]
      .filter(([, source]) => /from\s+["'](next-intl|use-intl)["']/.test(source))
      .map(([f]) => f.slice(SRC.length + 1));
    expect(offenders).toEqual([]);
    // The root layout must not wrap every page in a translation provider either.
    const root = readFileSync(join(SRC, "app/[locale]/layout.tsx"), "utf8");
    expect(root).not.toMatch(/<IntlProvider|import\s*{[^}]*IntlProvider/);
  });

  // Precompiled messages (next.config.ts): without them next-intl's ICU parser (about 10 KB gzip)
  // is back on every page that translates in the browser.
  it("keeps the messages precompiled and the parser-free formatter", () => {
    const alias = nextConfig.turbopack?.resolveAlias?.["use-intl/format-message"];
    expect(String(alias)).toMatch(
      /use-intl\/dist\/(esm|cjs)\/(production|development)\/format-message\/format-only\.js$/,
    );
    const rule = nextConfig.turbopack?.rules?.["*.json"] as
      { loaders: { loader: string; options: { messages: { precompile: boolean } } }[] } | undefined;
    expect(rule?.loaders[0]?.loader).toBe("next-intl/extractor/catalogLoader");
    expect(rule?.loaders[0]?.options.messages.precompile).toBe(true);
  });

  // Without this flag every client import from @korza/ui pulled the whole package (dialogs, the OTP
  // form, ...) into the first load.
  it("lets the bundler drop unused @korza/ui code", () => {
    const pkg = JSON.parse(readFileSync(resolve(SRC, "../../../packages/ui/package.json"), "utf8"));
    expect(pkg.sideEffects).toEqual(["**/*.css"]);
  });
});
