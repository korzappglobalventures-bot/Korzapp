import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Alert,
  Field,
  Textarea,
  humaniseCode,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useReturnFocus } from "../shell/use-return-focus";

const KNOWN_ERRORS = new Set([
  "forbidden",
  "forbidden_self",
  "invalid_input",
  "not_found",
  "already_holds",
  "request_open",
  "maker_checker",
  "not_reviewable",
  "stale_version",
  "expired",
  "reason_required",
  "last_super_admin",
  "invalid_state",
  "rate_limited",
  "idempotency_conflict",
  "request_in_progress",
  "aal2_required",
]);

/** Words and dates shared by the screens: role names, request kinds, and a plain-language message for each server error code. */
export function useStaffText() {
  const t = useTranslations("adminAdminUsers");
  const locale = useLocale();
  return {
    role: (code: string) =>
      t.has(`role.${code}` as never) ? t(`role.${code}` as never) : humaniseCode(code),
    /** A permission key in plain words ("See orders"); the key itself is shown small underneath where it matters. */
    permission: (key: string) => {
      const id = `permission.${key.replace(/\./g, "_")}`;
      return t.has(id as never) ? t(id as never) : humaniseCode(key.replace(/\./g, "_"));
    },
    error: (e: unknown) => {
      const code = e instanceof Error ? e.message : "";
      return t(`errors.${KNOWN_ERRORS.has(code) ? code : "generic"}` as never);
    },
    date: (iso: string | null) =>
      iso
        ? new Date(iso).toLocaleString(locale === "hi" ? "hi-IN" : "en-IN", {
            dateStyle: "medium",
            timeStyle: "short",
          })
        : "",
    person: (p: { display_name: string | null }) => p.display_name ?? t("nameNotSet"),
  };
}

export function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold">{children}</h2>;
}

type ReasonDialogProps = {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  extra?: ReactNode;
  reasonRequired: boolean;
  /** Names the act ("Remove role"). */
  confirmLabel: string;
  /** "destructive" paints the confirm button red: suspend, remove, reject (wave 1 T2). */
  tone?: "destructive" | "default";
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (reason: string | null, idempotencyKey: string) => void;
};

/**
 * The reason-and-confirm dialog every change goes through. The body is mounted only while the dialog is open, so its fields and its
 * idempotency key start fresh each time. A retry after a network failure inside one opening repeats the same key, so it cannot act twice.
 */
export function ReasonDialog(p: ReasonDialogProps) {
  const focus = useReturnFocus();
  return (
    <Dialog open={p.open} onOpenChange={(next) => (next ? undefined : p.onCancel())}>
      <DialogContent {...focus}>
        <ReasonBody {...p} />
      </DialogContent>
    </Dialog>
  );
}

function ReasonBody({
  title,
  description,
  extra,
  reasonRequired,
  confirmLabel,
  tone = "default",
  pending,
  error,
  onCancel,
  onConfirm,
}: ReasonDialogProps) {
  const t = useTranslations("adminAdminUsers");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      {extra}
      <Field
        label={reasonRequired ? t("reasonLabel") : t("reasonLabelOptional")}
        hint={t("reasonHint")}
        error={showError ? t("reasonRequired") : undefined}
        required={reasonRequired}
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={1000}
            onChange={(e) => {
              setReason(e.target.value);
              setShowError(false);
            }}
          />
        )}
      </Field>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          variant={tone === "destructive" ? "destructive" : "default"}
          disabled={pending}
          onClick={() => {
            const trimmed = reason.trim();
            if (reasonRequired && trimmed === "") {
              setShowError(true);
              return;
            }
            onConfirm(trimmed === "" ? null : trimmed, key);
          }}
        >
          {confirmLabel}
        </Button>
      </DialogFooter>
    </>
  );
}
