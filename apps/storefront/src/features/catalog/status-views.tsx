"use client";

import type { Locale } from "@korza/i18n";
import { buttonVariants, ErrorState, NotFoundState } from "@korza/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { localePath } from "./paths";
import { useStatusStrings } from "./status-strings";

function useLocale(): Locale {
  const pathname = usePathname() ?? "/";
  return pathname === "/hi" || pathname.startsWith("/hi/") ? "hi" : "en";
}

/** Route error UI: says what happened and what to do next (docs/DESIGN.md 3.3), the shared ErrorState with the page's
 *  one h1. The words come from the shop layout (status-strings.tsx), not from the message files, to keep them out of the bundle. */
export function CatalogErrorView({ reset }: { reset: () => void }) {
  const s = useStatusStrings();
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <ErrorState
        headingLevel={1}
        title={s.errorTitle}
        hint={s.errorHint}
        retryLabel={s.errorRetry}
        onRetry={reset}
      />
    </div>
  );
}

export function CatalogNotFoundView() {
  const locale = useLocale();
  const s = useStatusStrings();
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      {/* One h1 (DESIGN 6.4), and the ways forward the hint promises: search, or home to browse the shops. */}
      <NotFoundState
        headingLevel={1}
        title={s.notFoundTitle}
        hint={s.notFoundHint}
        back={
          <Link href={localePath(locale, "/search")} className={buttonVariants()}>
            {s.notFoundSearch}
          </Link>
        }
        links={
          <Link href={localePath(locale, "/")} className={buttonVariants({ variant: "outline" })}>
            {s.notFoundAction}
          </Link>
        }
      />
    </div>
  );
}
