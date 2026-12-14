"use client";

import { Button, Field, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { reportReview } from "./actions";
import { REPORT_NOTE_MAX, REPORT_REASONS } from "./core";
import type { WriteState } from "./types";

const KNOWN_ERRORS = ["invalid_input", "not_found", "rate_limited"];
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `report.errors.${code}` : "report.errors.generic";
}

/**
 * "Report this review" under one published review. A native disclosure (keyboard and screen-reader friendly). A report only
 * tells the shop team; it never hides the review. Signed-out visitors get a sign-in link instead.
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
  const [state, submit, pending] = useActionState<WriteState, FormData>(reportReview, {
    status: "idle",
  });

  if (!signedIn || state.status === "signed_out") {
    return (
      <Link href={loginHref} className="text-sm text-muted-foreground underline underline-offset-4">
        {t("report.signIn")}
      </Link>
    );
  }
  if (state.status === "ok") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {state.info === "already" ? t("report.already") : t("report.success")}
      </p>
    );
  }
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-muted-foreground underline underline-offset-4">
        {t("report.toggle")}
      </summary>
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
            {t(errorKey(state.code))}
          </ActionMessage>
        ) : null}
        <div>
          <Button type="submit" variant="outline" loading={pending}>
            {t("report.submit")}
          </Button>
        </div>
      </form>
    </details>
  );
}
