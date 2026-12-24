"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setReviewHelpful } from "./actions";

/**
 * "Helpful" under one published review: a toggle (aria-pressed) with the count. One mark per signed-in person, never on your own
 * review (the count is shown as plain text there); a mark never changes the rating. Signed-out visitors see the count and a
 * sign-in link. The texts are the wave 3 namespace `helpful` group only.
 */
export function HelpfulButton({
  reviewId,
  count,
  voted,
  own,
  signedIn,
  loginHref,
}: {
  reviewId: string;
  count: number;
  voted: boolean;
  own: boolean;
  signedIn: boolean;
  loginHref: string;
}) {
  const t = useTranslations("wave3Storefront");
  const [on, setOn] = useState(voted);
  const [n, setN] = useState(count);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const counted = n > 0 ? t("helpful.count", { count: n }) : null;
  if (own || !signedIn) {
    return (
      <span className="inline-flex min-h-11 flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
        {counted}
        {!own && !signedIn ? (
          <Link href={loginHref} className="underline underline-offset-4">
            {t("helpful.signIn")}
          </Link>
        ) : null}
      </span>
    );
  }

  function toggle() {
    setError(null);
    startTransition(async () => {
      const res = await setReviewHelpful(reviewId, !on);
      if (res.status === "ok") {
        setOn(res.helpful);
        setN(res.count);
      } else if (res.status === "signed_out") {
        setError(t("helpful.signedOut"));
      } else {
        setError(res.code === "rate_limited" ? t("helpful.rateLimited") : t("helpful.error"));
      }
    });
  }

  return (
    <span className="inline-flex min-h-11 flex-wrap items-center gap-x-3 text-sm">
      <button
        type="button"
        aria-pressed={on}
        disabled={pending}
        onClick={toggle}
        className="inline-flex min-h-11 items-center rounded-full border border-border px-3 font-medium hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-secondary disabled:opacity-60"
      >
        {on ? t("helpful.marked") : t("helpful.mark")}
      </button>
      {counted ? <span className="text-muted-foreground">{counted}</span> : null}
      {error ? (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
