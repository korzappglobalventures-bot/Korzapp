"use client";

import { Button, Field, FormMessage, Textarea } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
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
          <Textarea {...c} name="body" maxLength={8000} required rows={4} className="min-h-24" />
        )}
      </Field>
      <p className="sr-only" role="status">
        {pending ? t("thread.sending") : ""}
      </p>
      {/* The result sits beside the button that was pressed (wave 1 T1). */}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={pending}>
          {t("thread.send")}
        </Button>
        <FormMessage
          key={state.status === "idle" ? 0 : state.seq}
          tone={state.status === "ok" ? "success" : "error"}
        >
          {state.status === "error"
            ? t(errorKey(state.code))
            : state.status === "ok"
              ? t("thread.sent")
              : null}
        </FormMessage>
      </div>
    </form>
  );
}
