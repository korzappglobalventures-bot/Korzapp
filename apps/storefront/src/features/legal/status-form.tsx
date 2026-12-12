"use client";

import { Button, Field, Input } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import type { GrievanceStatusState } from "./action-types";
import { checkGrievanceStatus } from "./actions";
import { legalT } from "./legal-t";

const KNOWN_ERRORS = ["invalid_input", "not_found"];
const STATUSES = [
  "received",
  "acknowledged",
  "investigating",
  "resolved",
  "rejected",
  "escalated",
] as const;

/** Reference number + the contact used at submission -> status and the four timestamps, nothing else. */
export function StatusForm({ locale }: { locale: Locale }) {
  const t = legalT(locale);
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

        {state.status === "error" ? (
          <ActionMessage key={state.seq} variant="error">
            {t(
              `grievance.status.form.errors.${
                KNOWN_ERRORS.includes(state.code) ? state.code : "generic"
              }`,
            )}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {pending ? t("grievance.status.form.submitting") : ""}
        </p>

        <div>
          <Button type="submit" loading={pending}>
            {t("grievance.status.form.submit")}
          </Button>
        </div>
      </form>

      {state.status === "ok" ? (
        <ActionMessage key={`result-${state.seq}`} variant="info">
          <div className="flex flex-col gap-1">
            <p className="font-semibold">{t("grievance.status.result.heading")}</p>
            <p>
              {t(
                `grievance.status.result.statusLabel.${
                  STATUSES.includes(state.result.status as (typeof STATUSES)[number])
                    ? state.result.status
                    : "received"
                }`,
              )}
            </p>
            <p>{t("grievance.status.result.receivedAt", { date: new Date(state.result.receivedAt) })}</p>
            {state.result.acknowledgedAt ? (
              <p>
                {t("grievance.status.result.acknowledgedAt", {
                  date: new Date(state.result.acknowledgedAt),
                })}
              </p>
            ) : (
              <p>
                {t("grievance.status.result.acknowledgeDue", {
                  date: new Date(state.result.acknowledgeDueAt),
                })}
              </p>
            )}
            {state.result.resolvedAt ? (
              <p>
                {t("grievance.status.result.resolvedAt", { date: new Date(state.result.resolvedAt) })}
              </p>
            ) : (
              <p>
                {t("grievance.status.result.resolveDue", { date: new Date(state.result.resolveDueAt) })}
              </p>
            )}
          </div>
        </ActionMessage>
      ) : null}
    </div>
  );
}
