"use client";

import { Button, Field, FormMessage, Input } from "@korza/ui";
import { useLocale, useTranslations } from "next-intl";
import { legalDate } from "./legal-date";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { GrievanceStatusState } from "./action-types";
import { checkGrievanceStatus } from "./actions";

const KNOWN_ERRORS = ["invalid_input", "not_found"];
const STATUSES = [
  "received",
  "acknowledged",
  "investigating",
  "resolved",
  "rejected",
  "escalated",
] as const;

/** `code` is a stable error string from the server, not a literal next-intl knows at compile time;
 * the explicit `: string` return widens the key so `t()` takes its generic (checked-at-runtime) path. */
function statusFormErrorKey(code: string): string {
  return KNOWN_ERRORS.includes(code)
    ? `grievance.status.form.errors.${code}`
    : "grievance.status.form.errors.generic";
}

/** Same widening as `statusFormErrorKey`, for the grievance status label. */
function statusLabelKey(status: string): string {
  return (STATUSES as readonly string[]).includes(status)
    ? `grievance.status.result.statusLabel.${status}`
    : "grievance.status.result.statusLabel.received";
}

/** Reference number + the contact used at submission -> status and the four timestamps, nothing else. */
export function StatusForm() {
  const t = useTranslations("legal");
  const locale = useLocale();
  const [state, submit, pending] = useActionState<GrievanceStatusState, FormData>(
    checkGrievanceStatus,
    { status: "idle" },
  );

  return (
    <div className="flex flex-col gap-6">
      <form action={submit} className="flex flex-col gap-4">
        <Field label={t("grievance.status.form.referenceNumber")} required>
          {(c) => <Input {...c} name="reference" required />}
        </Field>
        <Field label={t("grievance.status.form.contact")} required>
          {(c) => <Input {...c} name="contact" required />}
        </Field>

        <p className="sr-only" role="status">
          {pending ? t("grievance.status.form.submitting") : ""}
        </p>

        {/* The result sits beside the button that was pressed (wave 1 T1). */}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={pending}>
            {t("grievance.status.form.submit")}
          </Button>
          <FormMessage key={state.status === "error" ? state.seq : 0} tone="error">
            {state.status === "error" ? t(statusFormErrorKey(state.code)) : null}
          </FormMessage>
        </div>
      </form>

      {state.status === "ok" ? (
        <ActionMessage key={`result-${state.seq}`} variant="info">
          <div className="flex flex-col gap-1">
            <p className="font-semibold">{t("grievance.status.result.heading")}</p>
            <p>{t(statusLabelKey(state.result.status))}</p>
            <p>
              {t("grievance.status.result.receivedAt", {
                date: legalDate(state.result.receivedAt, locale),
              })}
            </p>
            {state.result.acknowledgedAt ? (
              <p>
                {t("grievance.status.result.acknowledgedAt", {
                  date: legalDate(state.result.acknowledgedAt, locale),
                })}
              </p>
            ) : (
              <p>
                {t("grievance.status.result.acknowledgeDue", {
                  date: legalDate(state.result.acknowledgeDueAt, locale),
                })}
              </p>
            )}
            {state.result.resolvedAt ? (
              <p>
                {t("grievance.status.result.resolvedAt", {
                  date: legalDate(state.result.resolvedAt, locale),
                })}
              </p>
            ) : (
              <p>
                {t("grievance.status.result.resolveDue", {
                  date: legalDate(state.result.resolveDueAt, locale),
                })}
              </p>
            )}
          </div>
        </ActionMessage>
      ) : null}
    </div>
  );
}
