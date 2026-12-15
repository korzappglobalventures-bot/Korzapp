"use client";

import { Button, Card, Field, cn, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import { cancelReturn } from "./actions";
import { errorKey } from "./core";

const MAX_REASON = 300; // mirrors api.cancel_my_return; the RPC is the authority

/** "Cancel this return" with an inline confirmation. Shown only while the server says `can_cancel`. */
export function CancelReturn({ returnId }: { returnId: string }) {
  const t = useTranslations("returns");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ code: string; seq: number } | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) headingRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <div>
        <Button ref={openerRef} variant="outline" onClick={() => setOpen(true)}>
          {t("cancel.button")}
        </Button>
      </div>
    );
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    let code = "network";
    try {
      const res = await cancelReturn(returnId, reason);
      if (res.status === "ok") {
        router.refresh();
        setOpen(false);
        setPending(false);
        return;
      }
      code = res.code;
    } catch {
      /* stays "network" */
    }
    setError({ code, seq: Date.now() });
    setPending(false);
  }

  return (
    <Card className="p-4">
      <form
        onSubmit={confirm}
        className="flex flex-col gap-4"
        aria-labelledby="cancel-return-heading"
      >
        <div className="flex flex-col gap-1">
          <h2
            id="cancel-return-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t("cancel.heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("cancel.body")}</p>
        </div>
        <Field label={t("cancel.reasonLabel")} hint={t("cancel.reasonHint", { max: MAX_REASON })}>
          {(c) => (
            <textarea
              {...c}
              rows={3}
              maxLength={MAX_REASON}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={cn(inputClassName, "h-auto min-h-24 py-2")}
            />
          )}
        </Field>
        {error ? (
          <ActionMessage key={error.seq} variant="error">
            {t(errorKey("cancel", error.code))}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {pending ? t("cancel.cancelling") : ""}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="destructive" loading={pending}>
            {pending ? t("cancel.cancelling") : t("cancel.confirm")}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t("cancel.keep")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
