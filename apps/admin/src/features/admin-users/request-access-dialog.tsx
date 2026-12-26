import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DigitsInput,
  Field,
  Textarea,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useRequestGrant, useRoles } from "./hooks";
import { useStaffText } from "./common";
import { useReturnFocus } from "../shell/use-return-focus";

/**
 * Ask for a platform role for a person who has already signed in. The number must match exactly. The warning and the
 * invitation length are shown BEFORE sending: whoever approves must confirm the person out of band, because anyone who
 * controls the phone number can sign in during the invitation.
 */
export function RequestAccessDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const focus = useReturnFocus();
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent {...focus}>
        <RequestAccessBody onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted only while the dialog is open, so the fields, the outcome and the idempotency key start fresh each time. */
function RequestAccessBody({ onClose }: { onClose: () => void }) {
  const t = useTranslations("adminAdminUsers");
  const text = useStaffText();
  const roles = useRoles();
  const send = useRequestGrant();
  const [digits, setDigits] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const [outcome, setOutcome] = useState<"sent" | "not_found" | null>(null);
  const [key] = useState(() => crypto.randomUUID());

  const roleList = roles.data?.roles ?? [];
  const canSubmit = digits.length === 10 && roleCode !== "";

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("request.title")}</DialogTitle>
        <DialogDescription>{t("request.intro")}</DialogDescription>
      </DialogHeader>
      {outcome === "sent" ? (
        <Alert variant="success">{t("request.sent")}</Alert>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canSubmit) {
              setShowError(true);
              return;
            }
            send.mutate(
              {
                phone: digits,
                roleCode,
                reason: reason.trim() === "" ? null : reason.trim(),
                idempotencyKey: key,
              },
              { onSuccess: (r) => setOutcome(r.found ? "sent" : "not_found") },
            );
          }}
        >
          <Field
            label={t("request.phoneLabel")}
            hint={t("request.phoneHint")}
            error={showError && digits.length !== 10 ? t("request.phoneRequired") : undefined}
            required
          >
            {(c) => (
              <DigitsInput
                {...c}
                value={digits}
                onValueChange={(v) => {
                  setDigits(v);
                  setShowError(false);
                  setOutcome(null);
                }}
                maxDigits={10}
              />
            )}
          </Field>
          <Field
            label={t("request.roleLabel")}
            error={showError && roleCode === "" ? t("request.roleRequired") : undefined}
            required
          >
            {(c) => (
              <select
                {...c}
                value={roleCode}
                onChange={(e) => setRoleCode(e.target.value)}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
              >
                <option value="">{t("request.rolePlaceholder")}</option>
                {roleList.map((r) => (
                  <option key={r.code} value={r.code}>
                    {text.role(r.code)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t("reasonLabelOptional")} hint={t("reasonHint")}>
            {(c) => (
              <Textarea
                {...c}
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <Alert variant="info">
            {t("request.outOfBand", {
              days: roles.data?.invite_expiry_days ?? 3,
            })}
          </Alert>
          <p className="text-sm text-muted-foreground">
            {t("request.process", { days: roles.data?.request_expiry_days ?? 7 })}
          </p>
          {outcome === "not_found" ? <Alert variant="error">{t("request.notFound")}</Alert> : null}
          {send.error ? <Alert variant="error">{text.error(send.error)}</Alert> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={send.isPending}>
              {t("request.submit")}
            </Button>
          </DialogFooter>
        </form>
      )}
      {outcome === "sent" ? (
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("close")}
          </Button>
        </DialogFooter>
      ) : null}
    </>
  );
}
