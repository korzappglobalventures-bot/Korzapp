"use client";

import { Button, Field, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { ActionMessage } from "../cart/action-message";
import { replyToTicket } from "./actions";
import type { SupportActionState } from "./types";

const KNOWN_ERRORS = ["invalid_input", "not_found", "ticket_closed", "network"];
function errorKey(code: string): string {
  return KNOWN_ERRORS.includes(code) ? `errors.${code}` : "errors.generic";
}

/** The reply box under a ticket thread. Re-keyed on each success so the box clears. */
export function ReplyForm({ ticketId }: { ticketId: string }) {
  const t = useTranslations("support");
  const [state, submit, pending] = useActionState<SupportActionState, FormData>(replyToTicket, {
    status: "idle",
  });
  return (
    <form
      key={state.status === "ok" ? state.seq : "form"}
      action={submit}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="ticketId" value={ticketId} />
      <Field label={t("thread.replyLabel")} required>
        {(c) => (
          <textarea
            {...c}
            name="body"
            maxLength={8000}
            required
            rows={4}
            className={`${inputClassName} h-auto min-h-24 py-2`}
          />
        )}
      </Field>
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      {state.status === "ok" ? (
        <ActionMessage key={state.seq} variant="success">
          {t("thread.sent")}
        </ActionMessage>
      ) : null}
      <p className="sr-only" role="status">
        {pending ? t("thread.sending") : ""}
      </p>
      <div>
        <Button type="submit" loading={pending}>
          {t("thread.send")}
        </Button>
      </div>
    </form>
  );
}
