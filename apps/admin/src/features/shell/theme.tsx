import { Button, Monitor, Moon, Sun } from "@korza/ui";
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";

// Light and dark for the admin app (class A 17, docs/DESIGN.md 1.4): defaults to light, and the person can switch
// to dark or to following the system. The `.dark` tokens in packages/ui globals.css were designed with the light
// ones; this only puts the class on <html> while the signed-in shell is mounted and removes it on unmount, so it
// never leaks onto another page.

export const THEMES = ["system", "light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
const STORAGE_KEY = "korza.admin.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

export function readTheme(): Theme {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return (THEMES as readonly string[]).includes(v ?? "") ? (v as Theme) : "light";
  } catch {
    return "light";
  }
}

function systemDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
}

/** The person's choice, kept in this browser, and the class on <html> that follows it (and the system, on "system"). */
export function usePanelTheme(): [Theme, (next: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    const root = document.documentElement;
    const media = typeof window.matchMedia === "function" ? window.matchMedia(DARK_QUERY) : null;
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && systemDark());
      root.classList.toggle("dark", dark);
      root.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    media?.addEventListener?.("change", apply);
    return () => {
      media?.removeEventListener?.("change", apply);
      root.classList.remove("dark");
      root.style.colorScheme = "";
    };
  }, [theme]);
  const choose = (next: Theme) => {
    setTheme(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // private mode: the choice lasts for this page only
    }
  };
  return [theme, choose];
}

const ICON = { system: Monitor, light: Sun, dark: Moon } as const;

/** One header button: shows the current theme and moves to the next (system, light, dark). */
export function ThemeSwitch({ theme, onChange }: { theme: Theme; onChange: (t: Theme) => void }) {
  const t = useTranslations("common.adminTheme");
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
  const Icon = ICON[theme];
  return (
    <Button
      type="button"
      variant="ghost"
      className="w-11 shrink-0 px-0"
      aria-label={t("switch", { current: t(theme), next: t(next) })}
      title={t("switch", { current: t(theme), next: t(next) })}
      onClick={() => onChange(next)}
    >
      <Icon aria-hidden="true" className="size-5" />
    </Button>
  );
}
