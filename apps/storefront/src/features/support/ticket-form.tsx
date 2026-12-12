"use client";

import { Button, Field, Input, inputClassName } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { submitTicket } from "./actions";
import { TICKET_CATEGORIES } from "./categories";
import type { SupportActionState } from "./types";

const KNOWN_ERRORS = [
  "invalid_input",
  "not_found",
  "ticket_closed",
  "profile_required",
  "idempotency_conflict",
  "network",
];
/** `code` is a stable string from the server; the explicit return type widens the key to next-intl's runtime-checked path. */
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `errors.${code}` : "errors.generic";
}

/** The "Raise a ticket" form. `orderId` / `shipmentId` are prefilled when it is opened from an order. */
export function TicketForm({
  locale,
  orderId,
  shipmentId,
  orderNo,
  idempotencyKey,
  defaultCategory,
}: {
  locale: Locale;
  orderId: string | null;
  shipmentId: string | null;
  orderNo: string | null;
  idempotencyKey: string;
  defaultCategory: string;
}) {
  const t = useTranslations("support");
  const [state, submit, pending] = useActionState<SupportActionState, FormData>(submitTicket, {
    status: "idle",
  });
  return (
    <form action={submit} className="flex flex-col gap-4">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {orderId ? <input type="hidden" name="orderId" value={orderId} /> : null}
      {shipmentId ? <input type="hidden" name="shipmentId" value={shipmentId} /> : null}
      {orderId ? (
        <p className="text-sm text-muted-foreground">
          {orderNo ? t("form.aboutOrder", { orderNo }) : t("form.aboutOrderGeneric")}
        </p>
      ) : null}

      <Field label={t("form.category")} required>
        {(c) => (
          <select
            {...c}
            name="category"
            defaultValue={defaultCategory}
            required
            className={inputClassName}
          >
            <option value="" disabled>
              {t("form.categoryPlaceholder")}
            </option>
            {TICKET_CATEGORIES.map((key) => (
              <option key={key} value={key}>
                {t(`categories.${key}.name`)}
              </option>
            ))}
          </select>
        )}
      </Field>

      <Field label={t("form.subject")} hint={t("form.subjectHint")} required>
        {(c) => <Input {...c} name="subject" maxLength={200} required />}
      </Field>

      <Field label={t("form.body")} hint={t("form.bodyHint")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            maxLength={8000}
            required
            rows={7}
            className={`${inputClassName} h-auto min-h-36 py-2`}
          />
        )}
      </Field>

      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <p className="sr-only" role="status">
        {pending ? t("form.submitting") : ""}
      </p>
      <div>
        <Button type="submit" loading={pending}>
          {t("form.submit")}
        </Button>
      </div>
    </form>
  );
}
