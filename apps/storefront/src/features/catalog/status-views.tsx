"use client";

import type { Locale } from "@korza/i18n";
import { buttonVariants, EmptyState } from "@korza/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { catalogT } from "./catalog-t";
import { localePath } from "./paths";

function useLocale(): Locale {
  const pathname = usePathname() ?? "/";
  return pathname === "/hi" || pathname.startsWith("/hi/") ? "hi" : "en";
}

/** Route error UI: says what happened and what to do next (docs/DESIGN.md 3.3). */
export function CatalogErrorView({ reset }: { reset: () => void }) {
  const locale = useLocale();
  const t = catalogT(locale);
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <EmptyState
        role="alert"
        title={t("error.title")}
        hint={t("error.hint")}
        action={
          <button type="button" onClick={reset} className={buttonVariants()}>
            {t("error.retry")}
          </button>
        }
      />
    </div>
  );
}

export function CatalogNotFoundView() {
  const locale = useLocale();
  const t = catalogT(locale);
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <EmptyState
        title={t("notFound.title")}
        hint={t("notFound.hint")}
        action={
          <Link href={localePath(locale, "/")} className={buttonVariants()}>
            {t("notFound.action")}
          </Link>
        }
      />
    </div>
  );
}
