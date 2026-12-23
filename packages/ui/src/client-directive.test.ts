import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// A component that imports a client-only React hook must say "use client": the storefront (Next.js server components)
// imports the @korza/ui barrel, and one module without the directive breaks its production build (wave 1b found five).
const HOOKS =
  /import\s*\{[^}]*\b(useState|useEffect|useLayoutEffect|useRef|useReducer|useContext|useMemo|useCallback|createContext)\b[^}]*\}\s*from\s*"react"/;

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? files(join(dir, d.name))
      : /\.tsx?$/.test(d.name) && !/\.test\.tsx?$/.test(d.name)
        ? [join(dir, d.name)]
        : [],
  );
}

describe('"use client" on hook modules', () => {
  it("every module that imports a client hook from react starts with the directive", () => {
    const missing = files(__dirname).filter((f) => {
      const src = readFileSync(f, "utf8");
      return HOOKS.test(src) && !/^\s*["']use client["'];/.test(src);
    });
    expect(missing).toEqual([]);
  });
});
