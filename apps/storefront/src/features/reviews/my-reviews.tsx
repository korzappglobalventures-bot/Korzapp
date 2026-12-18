"use client";

import { Button, Field, Input, inputClassName } from "@korza/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import { deleteReview, editReview } from "./actions";
import { LIMITS, REVIEW_LANGUAGES, formatDate } from "./core";
import { Stars } from "./stars";
import type { MyReview, WriteState } from "./types";

const KNOWN_ERRORS = [
  "invalid_input",
  "stale_version",
  "window_closed",
  "rate_limited",
  "invalid_state",
  "not_found",
  "reviews_suspended",
];
/** `code` is a stable string from the server; the `: string` return widens the key so t() takes its runtime-checked path. */
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `mine.errors.${code}` : "mine.errors.generic";
}

type Mode = "view" | "edit" | "delete";

/** After a successful write the server data is read again, so the status and version shown are the stored ones. */
function useRefreshOnOk(state: WriteState) {
  const router = useRouter();
  useEffect(() => {
    if (state.status === "ok") router.refresh();
  }, [state, router]);
}

function EditForm({ review, onClose }: { review: MyReview; onClose: () => void }) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(editReview, {
    status: "idle",
  });
  useRefreshOnOk(state);

  if (state.status === "ok") {
    return (
      <ActionMessage variant={state.info === "unchanged" ? "info" : "success"}>
        {state.info === "unchanged" ? t("mine.unchanged") : t("mine.saved")}
      </ActionMessage>
    );
  }
  return (
    <form action={submit} className="flex flex-col gap-4">
      <h4 className="font-medium">{t("mine.editHeading")}</h4>
      <input type="hidden" name="reviewId" value={review.id} />
      <input type="hidden" name="version" value={review.version} />
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{t("write.rating")}</legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="relative">
              <input
                type="radio"
                name="rating"
                value={n}
                required
                defaultChecked={n === review.rating}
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
        {(c) => (
          <Input {...c} name="title" maxLength={LIMITS.title} defaultValue={review.title ?? ""} />
        )}
      </Field>
      <Field label={t("write.body")}>
        {(c) => (
          <textarea
            {...c}
            name="body"
            maxLength={LIMITS.reviewBody}
            rows={5}
            defaultValue={review.body ?? ""}
            className={`${inputClassName} h-auto min-h-28 py-2`}
          />
        )}
      </Field>
      <Field label={t("write.language")}>
        {(c) => (
          <select {...c} name="language" defaultValue={review.language} className={inputClassName}>
            {REVIEW_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t(`write.languages.${l}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className="text-sm text-muted-foreground">{t("mine.hideNotice")}</p>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {t("mine.save")}
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("mine.cancel")}
        </Button>
      </div>
    </form>
  );
}

function DeleteForm({ review, onClose }: { review: MyReview; onClose: () => void }) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(deleteReview, {
    status: "idle",
  });
  useRefreshOnOk(state);

  if (state.status === "ok")
    return <ActionMessage variant="success">{t("mine.deleted")}</ActionMessage>;
  return (
    <form action={submit} className="flex flex-col gap-3">
      <input type="hidden" name="reviewId" value={review.id} />
      <input type="hidden" name="version" value={review.version} />
      <p>{t("mine.deleteConfirm")}</p>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" loading={pending}>
          {t("mine.deleteYes")}
        </Button>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("mine.cancel")}
        </Button>
      </div>
    </form>
  );
}

function MyReviewItem({ review, locale }: { review: MyReview; locale: string }) {
  const t = useTranslations("reviews");
  const [mode, setMode] = useState<Mode>("view");
  const gone = review.status === "removed";
  const statusKey = review.authorRemoved ? "deleted" : review.status;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-4">
      <p className="text-sm text-muted-foreground">
        {t("mine.item", { date: formatDate(review.createdAt, locale) })}
      </p>
      {!review.authorRemoved ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Stars rating={review.rating} label={t("summary.stars", { rating: review.rating })} />
          <span className="font-semibold">{review.title ?? t("item.untitled")}</span>
        </div>
      ) : null}
      {review.body && !gone ? <p className="whitespace-pre-line">{review.body}</p> : null}
      <p className="text-sm font-medium">{t(`mine.status.${statusKey}`)}</p>
      {mode === "edit" ? (
        <EditForm review={review} onClose={() => setMode("view")} />
      ) : mode === "delete" ? (
        <DeleteForm review={review} onClose={() => setMode("view")} />
      ) : gone ? null : (
        <>
          {!review.editable ? (
            <p className="text-sm text-muted-foreground">{t("mine.windowClosed")}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {review.editable ? (
              <Button type="button" variant="outline" onClick={() => setMode("edit")}>
                {t("mine.edit")}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setMode("delete")}>
              {t("mine.delete")}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/** The customer's own reviews of this product, one block per review (a product bought twice can have two). */
export function MyReviews({ reviews, locale }: { reviews: MyReview[]; locale: string }) {
  const t = useTranslations("reviews");
  if (reviews.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t("mine.heading")}</h3>
      <ul className="flex flex-col gap-3">
        {reviews.map((r) => (
          <MyReviewItem key={r.id} review={r} locale={locale} />
        ))}
      </ul>
    </div>
  );
}
