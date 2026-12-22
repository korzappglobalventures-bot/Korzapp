"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState } from "react";
import { FormSlot, ReportForm } from "./lazy-forms";

/**
 * "Report this review" under one published review. A native disclosure (keyboard and screen-reader friendly). A report only
 * tells the shop team; it never hides the review. Signed-out visitors get a sign-in link instead. The form loads the first
 * time the disclosure opens (lazy-forms.tsx) and stays mounted after, so a half-filled report survives closing it.
 */
export function ReportReview({
  reviewId,
  signedIn,
  loginHref,
}: {
  reviewId: string;
  signedIn: boolean;
  loginHref: string;
}) {
  const t = useTranslations("reviews");
  const [opened, setOpened] = useState(false);

  if (!signedIn) {
    return (
      <Link href={loginHref} className="text-sm text-muted-foreground underline underline-offset-4">
        {t("report.signIn")}
      </Link>
    );
  }
  return (
    <details
      className="text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted-foreground underline underline-offset-4">
        {t("report.toggle")}
      </summary>
      {opened ? (
        <FormSlot height="h-64">
          <ReportForm reviewId={reviewId} loginHref={loginHref} />
        </FormSlot>
      ) : null}
    </details>
  );
}
