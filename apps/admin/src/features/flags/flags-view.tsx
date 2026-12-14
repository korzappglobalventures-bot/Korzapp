import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  Field,
  Input,
  StatusChip,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { listFlags, type FeatureFlag } from "./mock";

const LOCALE = "en" as const;

/** DESIGN.md section 3.7: a typed confirmation for a dangerous action (here, flipping a platform
 * kill switch), on top of the usual mandatory reason. The user must type the flag's own key
 * exactly before Confirm is accepted (same shape as ../compliance/compliance-view.tsx's
 * TypedConfirmActionDialog). */
function TypedConfirmActionDialog({
  open,
  title,
  description,
  confirmPhrase,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmPhrase: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminFlags");
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [showTypedError, setShowTypedError] = useState(false);
  const [showReasonError, setShowReasonError] = useState(false);

  const reset = () => {
    setTyped("");
    setReason("");
    setShowTypedError(false);
    setShowReasonError(false);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          reset();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("typedConfirmLabel", { phrase: confirmPhrase })}
          error={showTypedError ? t("typedConfirmRequired", { phrase: confirmPhrase }) : undefined}
          required
        >
          {(c) => (
            <Input
              {...c}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setShowTypedError(false);
              }}
            />
          )}
        </Field>
        <Field
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showReasonError ? t("reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowReasonError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              const typedTrimmed = typed.trim();
              const reasonTrimmed = reason.trim();
              let blocked = false;
              if (typedTrimmed !== confirmPhrase) {
                setShowTypedError(true);
                blocked = true;
              }
              if (reasonTrimmed === "") {
                setShowReasonError(true);
                blocked = true;
              }
              if (blocked) return;
              onConfirm(reasonTrimmed);
              reset();
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function FlagRow({ flag, onToggle }: { flag: FeatureFlag; onToggle: (reason: string) => void }) {
  const t = useTranslations("adminFlags");
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <div
        role="group"
        aria-label={flag.key}
        className="flex flex-wrap items-start justify-between gap-2"
      >
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-sm font-medium">{flag.key}</p>
          <p className="text-sm text-muted-foreground">{flag.description}</p>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="rounded-md border border-border bg-background px-2 py-0.5 font-medium">
              {t(`kind.${flag.kind}`)}
            </span>
            {flag.kind !== "kill_switch" ? (
              <span className="tabular-nums">{t("rolloutLine", { pct: flag.rolloutPct })}</span>
            ) : null}
            <span className="tabular-nums">
              {t("lastUpdatedLine", {
                by: flag.updatedBy,
                when: formatDateTime(flag.updatedAt, LOCALE),
                version: flag.version,
              })}
            </span>
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <StatusChip
            machine="feature_flag"
            status={flag.enabled ? "enabled" : "disabled"}
            label={t(flag.enabled ? "status.enabled" : "status.disabled")}
          />
          <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
            {t(flag.enabled ? "turnOffAction" : "turnOnAction")}
          </Button>
        </div>
      </div>
      <TypedConfirmActionDialog
        open={confirmOpen}
        title={t(flag.enabled ? "turnOffConfirmTitle" : "turnOnConfirmTitle", { key: flag.key })}
        description={t(flag.enabled ? "turnOffConfirmBody" : "turnOnConfirmBody")}
        confirmPhrase={flag.key}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={(reason) => {
          onToggle(reason);
          setConfirmOpen(false);
        }}
      />
    </>
  );
}

export function FlagsView() {
  const t = useTranslations("adminFlags");
  const [flags, setFlags] = useState<FeatureFlag[]>(() => listFlags());

  const toggle = (key: string) => (_reason: string) => {
    setFlags((prev) =>
      prev.map((f) =>
        f.key === key
          ? {
              ...f,
              enabled: !f.enabled,
              version: f.version + 1,
              updatedBy: "You (Admin)",
              updatedAt: new Date().toISOString(),
            }
          : f,
      ),
    );
  };

  return (
    <div className="space-y-4">
      <Card className="hidden divide-y divide-border md:block">
        <p className="sr-only">{t("tableLabel")}</p>
        {flags.map((flag) => (
          <div key={flag.key} className="p-4">
            <FlagRow flag={flag} onToggle={toggle(flag.key)} />
          </div>
        ))}
      </Card>
      <ul className="space-y-2 md:hidden">
        {flags.map((flag) => (
          <li key={flag.key}>
            <Card className="p-3">
              <FlagRow flag={flag} onToggle={toggle(flag.key)} />
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
