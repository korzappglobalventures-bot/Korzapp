import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  FormMessage,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useLiftTakedown, useTakedown, useTakedownState } from "./hooks";

const REASON_MIN = 5;

function errorKey(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "maker_checker") return "makerChecker";
  if (m === "stale_version") return "stale";
  if (m === "invalid_state") return "invalidState";
  if (m === "invalid_input") return "invalid";
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}

/**
 * Staff takedown of a published product and the lift of a takedown (migration 0252). Shown on the review page for a
 * published product (not the staff member's own shop) and for a product paused by a takedown. A reason is required and the
 * shop sees it; lifting sends the product back to the queue.
 */
export function TakedownPanel({
  productId,
  status,
  version,
  own,
}: {
  productId: string;
  status: string;
  version: number;
  own: boolean;
}) {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const relevant = status === "published" || status === "paused";
  const state = useTakedownState(productId, relevant);
  const take = useTakedown(productId);
  const lift = useLiftTakedown(productId);
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<"taken" | "lifted" | null>(null);
  const ref = useRef<HTMLTextAreaElement | null>(null);

  if (!relevant) return null;
  const down = state.data?.taken_down === true;
  if (status === "paused" && !down) return null;
  if (state.isPending && relevant) return null;
  if (own) return null;

  const tooShort = reason.trim().length < REASON_MIN;
  const ask = () => {
    if (tooShort) {
      setMissing(true);
      ref.current?.focus();
      return;
    }
    setMissing(false);
    setConfirming(true);
  };
  const m = down ? lift : take;
  const send = () =>
    m.mutateAsync({ productId, reason, expectedVersion: version }).then(() => {
      setDone(down ? "lifted" : "taken");
      setReason("");
      setConfirming(false);
    });

  return (
    <Card className="space-y-3 p-4" role="region" aria-label={t("takedown.title")}>
      <h2 className="text-base font-semibold">
        {down ? t("takedown.liftTitle") : t("takedown.title")}
      </h2>
      {done ? <Alert variant="success">{t(`takedown.done.${done}`)}</Alert> : null}
      {down ? (
        <p className="text-sm">
          {t("takedown.current", {
            reason: state.data?.reason ?? "",
            at: state.data?.at ? formatDateTime(state.data.at, locale) : "",
          })}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("takedown.explain")}</p>
      )}
      {down ? <p className="text-sm text-muted-foreground">{t("takedown.liftExplain")}</p> : null}
      <Field
        label={t("takedown.reason")}
        hint={t("takedown.reasonHint", { min: REASON_MIN })}
        error={missing ? t("takedown.reasonRequired", { min: REASON_MIN }) : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            ref={ref}
            className="min-h-24"
            maxLength={2000}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (e.target.value.trim().length >= REASON_MIN) setMissing(false);
            }}
          />
        )}
      </Field>
      {!confirming && m.error ? (
        <FormMessage tone="error">{t(`takedown.errors.${errorKey(m.error)}` as never)}</FormMessage>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => (open ? ask() : setConfirming(false))}
        trigger={
          <Button size="lg" variant={down ? "outline" : "destructive"} disabled={m.isPending}>
            {down ? t("takedown.lift") : t("takedown.action")}
          </Button>
        }
        title={down ? t("takedown.liftConfirmTitle") : t("takedown.confirmTitle")}
        description={down ? t("takedown.liftConfirmBody") : t("takedown.confirmBody")}
        confirmLabel={down ? t("takedown.lift") : t("takedown.action")}
        pendingLabel={t("takedown.working")}
        cancelLabel={t("takedown.cancel")}
        tone={down ? "default" : "destructive"}
        onConfirm={send}
        error={m.error ? t(`takedown.errors.${errorKey(m.error)}` as never) : null}
      >
        <figure className="space-y-1 rounded-md bg-muted p-3 text-sm">
          <figcaption className="font-medium text-muted-foreground">
            {t("takedown.reason")}
          </figcaption>
          <blockquote className="whitespace-pre-wrap">{reason.trim()}</blockquote>
        </figure>
      </ConfirmDialog>
    </Card>
  );
}
