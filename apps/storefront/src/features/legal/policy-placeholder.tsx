import { Alert, BackLink } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { localePath } from "../catalog/paths";
import { PageFrame } from "../layout/page-frame";
import { legalT } from "./legal-t";

/**
 * Shared structure for every page whose text is not published yet (terms, privacy, returns, shipping, about,
 * contact): the shared page frame with a way home, the heading and one neutral line saying the page is being
 * prepared (decision D3: no internal wording, no "Last updated" date until real text exists). Nothing here states a
 * notice period, fee, return window or any other business value (CLAUDE.md: never invent these). `children`, when
 * given, is copy and links a page needs above that line (contact's ways to reach us).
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
    <PageFrame title={heading} back={<HomeBackLink locale={locale} label={t("policy.back")} />}>
      {children}
      <Alert variant="info">{t("policy.draftBanner")}</Alert>
    </PageFrame>
  );
}

/** "Back to home" as the shared, target-sized back link (it used to be a 21 px text link). */
export function HomeBackLink({ locale, label }: { locale: Locale; label: string }) {
  return (
    <BackLink asChild>
      <Link href={localePath(locale, "/")}>{label}</Link>
    </BackLink>
  );
}
