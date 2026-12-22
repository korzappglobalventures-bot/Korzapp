"use client";

import type { Locale } from "@korza/i18n";
import { buttonVariants, EmptyState } from "@korza/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { localePath } from "./paths";
import { useStatusStrings } from "./status-strings";

function useLocale(): Locale {
  const pathname = usePathname() ?? "/";
  return pathname === "/hi" || pathname.startsWith("/hi/") ? "hi" : "en";
}

/** Route error UI: says what happened and what to do next (docs/DESIGN.md 3.3). The words come
 *  from the shop layout (status-strings.tsx), not from the message files, to keep them out of the bundle. */
export function CatalogErrorView({ reset }: { reset: () => void }) {
  const s = useStatusStrings();
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <EmptyState
        role="alert"
        title={s.errorTitle}
        hint={s.errorHint}
        action={
          <button type="button" onClick={reset} className={buttonVariants()}>
            {s.errorRetry}
          </button>
        }
      />
    </div>
  );
}

export function CatalogNotFoundView() {
  const locale = useLocale();
  const s = useStatusStrings();
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <EmptyState
        title={s.notFoundTitle}
        hint={s.notFoundHint}
        action={
          <Link href={localePath(locale, "/")} className={buttonVariants()}>
            {s.notFoundAction}
          </Link>
        }
      />
    </div>
  );
}
