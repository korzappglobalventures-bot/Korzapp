"use client";

// Every review and Q&A form of the product page, in one module that the page loads only when a form
// is needed (React.lazy in write-review, report-review, questions and my-reviews). A signed-out
// visitor never needs any of them, so none of this is in the product page's first load (docs/05
// section 8.2). Each form owns its action state and shows its own success, error and signed-out
// answer; the toggles, sign-in links and fixed texts stay in the parent components.

import { Button, Field, Input, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { ActionMessage } from "../cart/action-message";
import {
  answerQuestion,
  askQuestion,
  deleteReview,
  editReview,
  reportReview,
  submitReview,
} from "./actions";
import {
  LIMITS,
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  REVIEW_LANGUAGES,
  defaultReviewLanguage,
} from "./core";
import type { MyReview, WriteState } from "./types";

/** `code` is a stable string from the server, not a literal next-intl knows at compile time; the `: string` return
 * widens the key so t() takes its runtime-checked path. */
function keyFor(prefix: string, known: string[], code: string): string {
  return known.includes(code) ? `${prefix}.errors.${code}` : `${prefix}.errors.generic`;
}
const WRITE_ERRORS = [
  "invalid_input",
  "not_delivered",
  "already_reviewed",
  "window_closed",
  "not_found",
  "media_not_supported",
  "reviews_suspended",
];
const MINE_ERRORS = [
  "invalid_input",
  "stale_version",
  "window_closed",
  "rate_limited",
  "invalid_state",
  "not_found",
  "reviews_suspended",
];
const REPORT_ERRORS = ["invalid_input", "not_found", "rate_limited"];
const QA_ERRORS = ["invalid_input", "not_found"];

function RatingChoice({
  legend,
  defaultRating,
}: {
  legend: React.ReactNode;
  defaultRating?: number;
}) {
  const t = useTranslations("reviews");
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="relative">
            <input
              type="radio"
              name="rating"
              value={n}
              required
              {...(defaultRating !== undefined ? { defaultChecked: n === defaultRating } : {})}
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
  );
}

/** The write-a-review form, for a buyer whose purchase can be reviewed now. */
export function WriteReviewForm({
  locale,
  orderItemId,
  loginHref,
}: {
  locale: string;
  orderItemId: string;
  loginHref: string;
}) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(submitReview, {
    status: "idle",
  });
  if (state.status === "signed_out") {
    return (
      <p>
        {t("write.signIn")}{" "}
        <Link href={loginHref} className="underline underline-offset-4">
          {t("write.signInLink")}
        </Link>
      </p>
    );
  }
  if (state.status === "ok") {
    return <ActionMessage variant="success">{t("write.success")}</ActionMessage>;
  }
  return (
    <form action={submit} className="flex flex-col gap-4">
      <input type="hidden" name="orderItemId" value={orderItemId} />
      <RatingChoice
        legend={
          <>
            {t("write.rating")} <span aria-hidden="true">*</span>
          </>
        }
      />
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
          {t(keyFor("write", WRITE_ERRORS, state.code))}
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

/** The report form inside the "Report this review" disclosure (signed-in visitors only). */
export function ReportForm({ reviewId, loginHref }: { reviewId: string; loginHref: string }) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(reportReview, {
    status: "idle",
  });
  if (state.status === "signed_out") {
    return (
      <Link href={loginHref} className="text-sm text-muted-foreground underline underline-offset-4">
        {t("report.signIn")}
      </Link>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="mt-2 text-sm text-muted-foreground">
        {state.info === "already" ? t("report.already") : t("report.success")}
      </p>
    );
  }
  return (
    <form action={submit} className="mt-2 flex flex-col gap-3">
      <input type="hidden" name="reviewId" value={reviewId} />
      <p>{t("report.intro")}</p>
      <Field label={t("report.reason")}>
        {(c) => (
          <select {...c} name="reason" required defaultValue="" className={inputClassName}>
            <option value="" disabled>
              {t("report.reason")}
            </option>
            {REPORT_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`report.reasons.${r}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label={t("report.note")} hint={t("report.noteHint")}>
        {(c) => (
          <textarea
            {...c}
            name="note"
            maxLength={REPORT_NOTE_MAX}
            rows={3}
            className={`${inputClassName} h-auto min-h-20 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(keyFor("report", REPORT_ERRORS, state.code))}
        </ActionMessage>
      ) : null}
      <div>
        <Button type="submit" variant="outline" loading={pending}>
          {t("report.submit")}
        </Button>
      </div>
    </form>
  );
}

/** The ask-a-question form (signed-in visitors only). */
export function AskForm({ productId, loginHref }: { productId: string; loginHref: string }) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(askQuestion, {
    status: "idle",
  });
  if (state.status === "signed_out") {
    return (
      <p>
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("qa.askSignIn")}
        </Link>
      </p>
    );
  }
  if (state.status === "ok")
    return <ActionMessage variant="success">{t("qa.askSuccess")}</ActionMessage>;
  return (
    <form action={submit} className="flex flex-col gap-3">
      <input type="hidden" name="productId" value={productId} />
      <Field label={t("qa.askLabel")} hint={t("qa.askHint")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            required
            minLength={LIMITS.questionMin}
            maxLength={LIMITS.questionMax}
            rows={3}
            className={`${inputClassName} h-auto min-h-20 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(keyFor("qa", QA_ERRORS, state.code))}
        </ActionMessage>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("qa.askSubmit")}
        </Button>
      </div>
    </form>
  );
}

/** The answer form, shown after "Answer this question" (signed-in visitors only). */
export function AnswerForm({ questionId, loginHref }: { questionId: string; loginHref: string }) {
  const t = useTranslations("reviews");
  const [state, submit, pending] = useActionState<WriteState, FormData>(answerQuestion, {
    status: "idle",
  });
  if (state.status === "ok")
    return <ActionMessage variant="success">{t("qa.answerSuccess")}</ActionMessage>;
  if (state.status === "signed_out") {
    return (
      <p>
        <Link href={loginHref} className="underline underline-offset-4">
          {t("qa.answerSignIn")}
        </Link>
      </p>
    );
  }
  return (
    <form action={submit} className="flex flex-col gap-3">
      <input type="hidden" name="questionId" value={questionId} />
      <Field label={t("qa.answerLabel")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            required
            minLength={LIMITS.answerMin}
            maxLength={LIMITS.answerMax}
            rows={3}
            className={`${inputClassName} h-auto min-h-20 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(keyFor("qa", QA_ERRORS, state.code))}
        </ActionMessage>
      ) : null}
      <div>
        <Button type="submit" loading={pending}>
          {t("qa.answerSubmit")}
        </Button>
      </div>
    </form>
  );
}

/** After a successful write the server data is read again, so the status and version shown are the stored ones. */
function useRefreshOnOk(state: WriteState) {
  const router = useRouter();
  useEffect(() => {
    if (state.status === "ok") router.refresh();
  }, [state, router]);
}

/** Edit one of the customer's own reviews. */
export function EditForm({ review, onClose }: { review: MyReview; onClose: () => void }) {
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
      <RatingChoice legend={t("write.rating")} defaultRating={review.rating} />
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
          {t(keyFor("mine", MINE_ERRORS, state.code))}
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

/** Confirm deleting one of the customer's own reviews. */
export function DeleteForm({ review, onClose }: { review: MyReview; onClose: () => void }) {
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
          {t(keyFor("mine", MINE_ERRORS, state.code))}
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
