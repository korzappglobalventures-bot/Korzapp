"use client";

import { Button, Field, Input, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { submitReview } from "./actions";
import { LIMITS, REVIEW_LANGUAGES, defaultReviewLanguage } from "./core";
import type { Eligibility, WriteState } from "./types";

const KNOWN_ERRORS = [
  "invalid_input",
  "not_delivered",
  "already_reviewed",
  "window_closed",
  "not_found",
  "media_not_supported",
  "reviews_suspended",
];

/** `code` is a stable string from the server, not a literal next-intl knows at compile time; the `: string` return
 * widens the key so t() takes its runtime-checked path. */
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `write.errors.${code}` : "write.errors.generic";
}

/**
 * The write-a-review area. Only a delivered purchase can be reviewed (api.my_review_eligibility): everyone else sees the
 * reason in words, never a dead button.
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
  const [state, submit, pending] = useActionState<WriteState, FormData>(submitReview, {
    status: "idle",
  });

  if (eligibility.state === "unknown") return null;

  if (eligibility.state === "signed_out" || state.status === "signed_out") {
    return (
      <p>
        {t("write.signIn")}{" "}
        <Link href={loginHref} className="underline underline-offset-4">
          {t("write.signInLink")}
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

  if (state.status === "ok") {
    return <ActionMessage variant="success">{t("write.success")}</ActionMessage>;
  }

  return (
    <form action={submit} className="flex flex-col gap-4">
      <input type="hidden" name="orderItemId" value={eligibility.orderItemId} />

      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">
          {t("write.rating")} <span aria-hidden="true">*</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="relative">
              <input
                type="radio"
                name="rating"
                value={n}
                required
                aria-label={t("write.ratingOption", { rating: n })}
                className="peer absolute inset-0 size-full cursor-pointer opacity-0"
              />
              <span className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border px-3 peer-checked:border-primary peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                {n}★
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field label={t("write.title")}>
        {(c) => <Input {...c} name="title" maxLength={LIMITS.title} />}
      </Field>

      <Field label={t("write.body")}>
        {(c) => (
          <textarea
            {...c}
            name="body"
            maxLength={LIMITS.reviewBody}
            rows={5}
            className={`${inputClassName} h-auto min-h-28 py-2`}
          />
        )}
      </Field>

      <Field label={t("write.language")}>
        {(c) => (
          <select
            {...c}
            name="language"
            defaultValue={defaultReviewLanguage(locale)}
            className={inputClassName}
          >
            {REVIEW_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t(`write.languages.${l}`)}
              </option>
            ))}
          </select>
        )}
      </Field>

      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}

      <div>
        <Button type="submit" loading={pending}>
          {t("write.submit")}
        </Button>
      </div>
    </form>
  );
}
