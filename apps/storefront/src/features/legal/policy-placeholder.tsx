import { Alert } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { localePath } from "../catalog/paths";
import { legalDate } from "./legal-date";
import { legalT } from "./legal-t";
import { LEGAL_VERSION_DATE } from "./version";

/**
 * Shared structure for every placeholder policy page (terms, privacy, returns, shipping, about,
 * contact): a visible draft banner, the heading, a "Last updated" date, and a link home. The real
 * legal text comes from the client and a lawyer; nothing here states a notice period, fee, return
 * window or any other business value (CLAUDE.md: never invent these). `children`, when given, is
 * extra copy a page needs above the draft banner (contact's "use the grievance form" note).
 */
export function PolicyPlaceholder({
  locale,
  heading,
  children,
}: {
  locale: Locale;
  heading: string;
  children?: ReactNode;
}) {
  const t = legalT(locale);
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-8">
      <h1 className="text-3xl font-bold">{heading}</h1>
      {children}
      <Alert variant="info">{t("policy.draftBanner")}</Alert>
      <p className="text-sm text-muted-foreground">
        {t("policy.lastUpdated", { date: legalDate(LEGAL_VERSION_DATE, locale) })}
      </p>
      <p>
        <Link href={localePath(locale, "/")} className="underline underline-offset-4">
          {t("policy.back")}
        </Link>
      </p>
    </div>
  );
}
