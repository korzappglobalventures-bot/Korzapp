"use client";

import { Button, Field, FormMessage, Input, Select, Textarea } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { localePath } from "../catalog/paths";
import { legalDate } from "./legal-date";
import type { SubmitGrievanceState } from "./action-types";
import { submitGrievance } from "./actions";

const KNOWN_ERRORS = ["invalid_input", "invalid_contact", "not_found", "rate_limited"];
export const AGAINST_TYPES = ["seller", "platform", "delivery", "listing", "other"] as const;
export type AgainstType = (typeof AGAINST_TYPES)[number];

/** `code` is a stable error string from the server, not a literal next-intl knows at compile time;
 * the explicit `: string` return widens the key so `t()` takes its generic (checked-at-runtime) path. */
function formErrorKey(code: string): string {
  return KNOWN_ERRORS.includes(code)
    ? `grievance.form.errors.${code}`
    : "grievance.form.errors.generic";
}

/**
 * The grievance intake form (PRD section 8, DESIGN.md 6.2): name, phone or email, optional order
 * number, category, message. On success shows the reference number and the two statutory
 * deadlines returned by the database (never computed client-side).
 */
export function GrievanceForm({
  locale,
  defaultCategory,
  defaultMessage,
}: {
  locale: Locale;
  /** Optional prefill (from the shop page "Report this shop" link). The visitor still reviews and submits. */
  defaultCategory?: AgainstType | undefined;
  defaultMessage?: string | undefined;
}) {
  const t = useTranslations("legal");
  const [state, submit, pending] = useActionState<SubmitGrievanceState, FormData>(submitGrievance, {
    status: "idle",
  });

  if (state.status === "ok") {
    return (
      <ActionMessage variant="success">
        <div className="flex flex-col gap-2">
          <p className="font-semibold">{t("grievance.success.heading")}</p>
          <p>{t("grievance.success.reference", { number: state.grievanceNo })}</p>
          <p>
            {t("grievance.success.acknowledgeBy", {
              date: legalDate(state.acknowledgeDueAt, locale),
            })}
          </p>
          <p>{t("grievance.success.resolveBy", { date: legalDate(state.resolveDueAt, locale) })}</p>
          <p>
            <Link
              href={localePath(locale, "/grievance/status")}
              className="underline underline-offset-4"
            >
              {t("grievance.success.checkStatusLink")}
            </Link>
          </p>
        </div>
      </ActionMessage>
    );
  }

  return (
    <form action={submit} className="flex flex-col gap-4">
      <Field label={t("grievance.form.name")} required>
        {(c) => <Input {...c} name="name" autoComplete="name" maxLength={120} required />}
      </Field>

      <Field label={t("grievance.form.contact")} hint={t("grievance.form.contactHint")} required>
        {(c) => <Input {...c} name="contact" required />}
      </Field>

      <Field label={t("grievance.form.orderNumber")}>
        {(c) => <Input {...c} name="orderNumber" />}
      </Field>

      <Field label={t("grievance.form.category")} required>
        {(c) => (
          <Select {...c} name="category" defaultValue={defaultCategory ?? ""} required>
            <option value="" disabled>
              {t("grievance.form.categoryPlaceholder")}
            </option>
            {AGAINST_TYPES.map((key) => (
              <option key={key} value={key}>
                {t(`grievance.form.categoryOptions.${key}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label={t("grievance.form.message")} required>
        {(c) => (
          <Textarea
            {...c}
            name="message"
            defaultValue={defaultMessage}
            maxLength={4000}
            required
            rows={6}
            className="min-h-32"
          />
        )}
      </Field>

      <p className="sr-only" role="status">
        {pending ? t("grievance.form.submitting") : ""}
      </p>

      {/* The result sits beside the button that was pressed (wave 1 T1). */}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          {t("grievance.form.submit")}
        </Button>
        <FormMessage key={state.status === "error" ? state.seq : 0} tone="error">
          {state.status === "error" ? t(formErrorKey(state.code)) : null}
        </FormMessage>
      </div>
    </form>
  );
}
