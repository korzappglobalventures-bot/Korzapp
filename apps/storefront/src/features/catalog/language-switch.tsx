"use client";

import type { Locale } from "@korza/i18n";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** Switches en <-> hi on the page you are on (English unprefixed, Hindi under /hi). */
export function LanguageSwitch({ locale, label }: { locale: Locale; label: string }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const target: Locale = locale === "hi" ? "en" : "hi";
  let path = pathname || "/";
  if (locale === "hi") path = path === "/hi" ? "/" : path.replace(/^\/hi(?=\/)/, "");
  else path = path === "/" ? "/hi" : `/hi${path}`;
  const href = search ? `${path}?${search}` : path;
  return (
    <Link
      href={href}
      hrefLang={target}
      lang={target}
      aria-label={`${target === "hi" ? "हिन्दी" : "English"} (${label})`}
      className="inline-flex min-h-11 items-center rounded-md px-1.5 text-sm font-medium hover:bg-accent"
    >
      {target === "hi" ? "हिन्दी" : "English"}
    </Link>
  );
}
