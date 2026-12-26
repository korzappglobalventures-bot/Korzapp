"use client";

import { Button, Field, FormMessage, Input, Select, Textarea } from "@korza/ui";
import type { Locale } from "@korza/i18n";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { submitTicket } from "./actions";
import { PicturePicker, usePicturePicker } from "./picture-picker";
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
  const w3 = useTranslations("wave3Storefront");
  const picker = usePicturePicker();
  const [state, submit, pending] = useActionState<SupportActionState, FormData>(submitTicket, {
    status: "idle",
  });
  // Upload the chosen pictures first (in the browser, to the private bucket), then raise the ticket with their ids.
  async function send(fd: FormData) {
    const ids = await picker.upload();
    if (ids === null) return;
    fd.set("attachments", ids);
    submit(fd);
  }
  return (
    <form action={send} className="flex flex-col gap-4">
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
          <Select {...c} name="category" defaultValue={defaultCategory} required>
            <option value="" disabled>
              {t("form.categoryPlaceholder")}
            </option>
            {TICKET_CATEGORIES.map((key) => (
              <option key={key} value={key}>
                {t(`categories.${key}.name`)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label={t("form.subject")} hint={t("form.subjectHint")} required>
        {(c) => <Input {...c} name="subject" maxLength={200} required />}
      </Field>

      <Field label={t("form.body")} hint={t("form.bodyHint")} required>
        {(c) => (
          <Textarea {...c} name="body" maxLength={8000} required rows={7} className="min-h-36" />
        )}
      </Field>

      <PicturePicker picker={picker} disabled={pending} labelId="ticket-pictures" />

      <p className="sr-only" role="status">
        {picker.uploading ? w3("ticketPhotos.uploading") : pending ? t("form.submitting") : ""}
      </p>
      {/* The result sits beside the button that was pressed (wave 1 T1). */}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending || picker.uploading}>
          {t("form.submit")}
        </Button>
        <FormMessage key={state.status === "error" ? state.seq : 0} tone="error">
          {state.status === "error" ? t(errorKey(state.code)) : null}
        </FormMessage>
      </div>
    </form>
  );
}
