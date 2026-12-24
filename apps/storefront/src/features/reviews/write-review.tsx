"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { FormSlot, WriteReviewForm } from "./lazy-forms";
import type { Eligibility } from "./types";

/**
 * The write-a-review area. Only a delivered purchase can be reviewed (api.my_review_eligibility): everyone else sees the
 * reason in words, never a dead button. The form itself loads only for a buyer who can write now (lazy-forms.tsx).
 */
export function WriteReview({
  locale,
  eligibility,
  loginHref,
}: {
  locale: string;
  eligibility: Eligibility;
  /** Locale-prefixed /login?next=... that returns to this page. */
  loginHref: string;
}) {
  const t = useTranslations("reviews");

  if (eligibility.state === "unknown") return null;

  if (eligibility.state === "signed_out") {
    return (
      // One sign-in pattern on the product page: the whole sentence is the link (as "Sign in to ask a question.").
      <p>
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("write.signIn")}
        </Link>
      </p>
    );
  }

  if (eligibility.state === "blocked") {
    const mine = eligibility.review;
    return (
      <div className="flex flex-col gap-1">
        <p>{t(`write.blocked.${eligibility.reason}`)}</p>
        {mine ? (
          <p className="text-sm text-muted-foreground">{t(`write.mine.${mine.status}`)}</p>
        ) : null}
      </div>
    );
  }

  return (
    <FormSlot height="h-96">
      <WriteReviewForm
        locale={locale}
        orderItemId={eligibility.orderItemId}
        loginHref={loginHref}
      />
    </FormSlot>
  );
}
