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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  getMockGrievance,
  isAckOverdue,
  isResolveOverdue,
  type Grievance,
  type GrievanceHistoryEntry,
} from "./mock";

const LOCALE = "en" as const;

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../catalog-waves/category-wave-detail-view.tsx's ConfirmActionDialog). */
function ConfirmActionDialog({
  open,
  title,
  description,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminGrievances");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          setReason("");
          setShowError(false);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("detail.reasonLabel")}
          hint={t("detail.reasonHint")}
          error={showError ? t("detail.reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("detail.makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("detail.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              const trimmed = reason.trim();
              if (trimmed === "") {
                e.preventDefault();
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
              setReason("");
              setShowError(false);
            }}
          >
            {t("detail.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function HistoryList({ history }: { history: GrievanceHistoryEntry[] }) {
  const t = useTranslations("adminGrievances");
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p className="font-medium">{t(`detail.historyKind.${h.kind}`)}</p>
          <p>{h.note}</p>
          <p className="text-muted-foreground tabular-nums">
            {h.by} · {formatDateTime(h.at, LOCALE)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function SlaBreakdown({ g }: { g: Grievance }) {
  const t = useTranslations("adminGrievances");
  const [now] = useState(() => Date.now());
  const ackOverdue = isAckOverdue(g, now);
  const resolveOverdue = isResolveOverdue(g, now);
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className={cn(ackOverdue && "font-medium text-destructive")}>
        {t("detail.ackDueLine", { when: formatDateTime(g.acknowledgeDueAt, LOCALE) })}
        {ackOverdue ? ` · ${t("detail.overdue")}` : ""}
        {g.acknowledgedAt
          ? ` · ${t("detail.ackedOnLine", { when: formatDateTime(g.acknowledgedAt, LOCALE) })}`
          : ""}
      </p>
      <p className={cn(resolveOverdue && "font-medium text-destructive")}>
        {t("detail.resolveDueLine", { when: formatDateTime(g.resolveDueAt, LOCALE) })}
        {resolveOverdue ? ` · ${t("detail.overdue")}` : ""}
        {g.resolvedAt
          ? ` · ${t("detail.resolvedOnLine", { when: formatDateTime(g.resolvedAt, LOCALE) })}`
          : ""}
      </p>
      <p className="text-muted-foreground">
        {g.copySentAt
          ? t("detail.copySentLine", { when: formatDateTime(g.copySentAt, LOCALE) })
          : t("detail.copyNotSent")}
      </p>
    </Card>
  );
}

function RecordResolutionDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (resolution: string, reason: string) => void;
}) {
  const t = useTranslations("adminGrievances");
  const [resolution, setResolution] = useState("");
  const [showError, setShowError] = useState(false);
  const [step, setStep] = useState<"form" | "confirm">("form");

  const close = () => {
    onClose();
    setResolution("");
    setShowError(false);
    setStep("form");
  };

  return (
    <>
      <Dialog open={open && step === "form"} onOpenChange={(next) => !next && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.recordResolution")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (resolution.trim() === "") {
                setShowError(true);
                return;
              }
              setStep("confirm");
            }}
          >
            <Field
              label={t("detail.resolutionLabel")}
              hint={t("detail.resolutionHint")}
              error={showError ? t("detail.resolutionRequired") : undefined}
              required
            >
              {(c) => (
                <Textarea
                  {...c}
                  value={resolution}
                  onChange={(e) => {
                    setResolution(e.target.value);
                    setShowError(false);
                  }}
                />
              )}
            </Field>
            <DialogFooter>
              <Button type="submit">{t("detail.continue")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog
        open={open && step === "confirm"}
        title={t("detail.recordResolutionConfirmTitle")}
        description={t("detail.recordResolutionConfirmBody")}
        onCancel={() => setStep("form")}
        onConfirm={(reason) => {
          onSave(resolution.trim(), reason);
          close();
        }}
      />
    </>
  );
}

function ActionsPanel({
  g,
  onAcknowledge,
  onRecordResolution,
  onSendCopy,
  onLogNchUpdate,
}: {
  g: Grievance;
  onAcknowledge: (reason: string) => void;
  onRecordResolution: (resolution: string, reason: string) => void;
  onSendCopy: (reason: string) => void;
  onLogNchUpdate: (reason: string) => void;
}) {
  const t = useTranslations("adminGrievances");
  const [ackOpen, setAckOpen] = useState(false);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [nchOpen, setNchOpen] = useState(false);

  const canAcknowledge = g.status === "received";
  const canResolve = g.status === "acknowledged" || g.status === "investigating";
  const canLogNch = g.nchReference !== null;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canAcknowledge ? (
          <Button variant="outline" onClick={() => setAckOpen(true)}>
            {t("detail.acknowledgeAction")}
          </Button>
        ) : null}
        {canResolve ? (
          <Button variant="outline" onClick={() => setResolveOpen(true)}>
            {t("detail.recordResolution")}
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => setCopyOpen(true)}>
          {t("detail.sendCopyAction")}
        </Button>
        {canLogNch ? (
          <Button variant="outline" onClick={() => setNchOpen(true)}>
            {t("detail.logNchAction")}
          </Button>
        ) : null}
      </div>

      <ConfirmActionDialog
        open={ackOpen}
        title={t("detail.acknowledgeConfirmTitle")}
        description={t("detail.acknowledgeConfirmBody")}
        onCancel={() => setAckOpen(false)}
        onConfirm={(reason) => {
          onAcknowledge(reason);
          setAckOpen(false);
        }}
      />

      <RecordResolutionDialog
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        onSave={(resolution, reason) => {
          onRecordResolution(resolution, reason);
          setResolveOpen(false);
        }}
      />

      <ConfirmActionDialog
        open={copyOpen}
        title={t("detail.sendCopyConfirmTitle")}
        description={t("detail.sendCopyConfirmBody")}
        onCancel={() => setCopyOpen(false)}
        onConfirm={(reason) => {
          onSendCopy(reason);
          setCopyOpen(false);
        }}
      />

      <ConfirmActionDialog
        open={nchOpen}
        title={t("detail.logNchConfirmTitle")}
        description={t("detail.logNchConfirmBody")}
        onCancel={() => setNchOpen(false)}
        onConfirm={(reason) => {
          onLogNchUpdate(reason);
          setNchOpen(false);
        }}
      />
    </>
  );
}

export function GrievanceDetailView({
  grievanceId,
  onClose,
}: {
  grievanceId: string;
  onClose: () => void;
}) {
  const t = useTranslations("adminGrievances");
  const [g, setG] = useState<Grievance | null>(() => getMockGrievance(grievanceId));

  const addHistory = (entry: Omit<GrievanceHistoryEntry, "id">): GrievanceHistoryEntry => ({
    id: crypto.randomUUID(),
    ...entry,
  });

  const acknowledge = (reason: string) => {
    setG((prev) => {
      if (!prev) return prev;
      const now = new Date().toISOString();
      return {
        ...prev,
        status: "acknowledged",
        acknowledgedAt: now,
        handledBy: "You (Admin)",
        history: [
          addHistory({ kind: "acknowledged", note: reason, by: "You (Admin)", at: now }),
          ...prev.history,
        ],
      };
    });
  };

  const recordResolution = (resolution: string, reason: string) => {
    setG((prev) => {
      if (!prev) return prev;
      const now = new Date().toISOString();
      return {
        ...prev,
        status: "resolved",
        resolvedAt: now,
        resolution,
        history: [
          addHistory({
            kind: "resolved",
            note: `${resolution} (${reason})`,
            by: "You (Admin)",
            at: now,
          }),
          ...prev.history,
        ],
      };
    });
  };

  const sendCopy = (reason: string) => {
    setG((prev) => {
      if (!prev) return prev;
      const now = new Date().toISOString();
      return {
        ...prev,
        copySentAt: now,
        history: [
          addHistory({ kind: "copy_sent", note: reason, by: "You (Admin)", at: now }),
          ...prev.history,
        ],
      };
    });
  };

  const logNchUpdate = (reason: string) => {
    setG((prev) => {
      if (!prev) return prev;
      const now = new Date().toISOString();
      return {
        ...prev,
        history: [
          addHistory({ kind: "nch_update", note: reason, by: "You (Admin)", at: now }),
          ...prev.history,
        ],
      };
    });
  };

  if (!g) {
    return (
      <Sheet open onOpenChange={(next) => !next && onClose()}>
        <SheetContent side="right" className="sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{t("detail.heading")}</SheetTitle>
          </SheetHeader>
          <p className="text-sm text-muted-foreground">{t("errorTitle")}</p>
          <SheetFooter>
            <button
              type="button"
              className={buttonVariants({ variant: "outline" })}
              onClick={onClose}
            >
              {t("detail.backToList")}
            </button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{g.grievanceNo}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <StatusChip
                machine="grievance"
                status={g.status}
                label={t(`status.grievance.${g.status}`)}
              />
            }
          >
            <Card className="space-y-1 p-3 text-sm">
              <p>
                {t("detail.complainantLabel")}: {g.complainantName} ·{" "}
                {t("contactMasked", { last4: g.complainantContactLast4 })}
              </p>
              <p>
                {t("detail.againstLabel")}: {t(`against.${g.againstType}`)}
                {g.sellerName ? ` · ${g.sellerName}` : ""}
              </p>
              <p>
                {t("detail.orderLabel")}: {g.orderNo ?? t("detail.none")}
              </p>
              <p>
                {t("detail.sourceLabel")}: {t(`source.${g.source}`)}
                {g.nchReference ? ` · ${g.nchReference}` : ""}
              </p>
            </Card>
          </Section>

          <Section heading={t("detail.headingComplaintCopy")}>
            <Card className="p-3 text-sm">{g.description}</Card>
          </Section>

          <Section heading={t("detail.headingSla")}>
            <SlaBreakdown g={g} />
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel
              g={g}
              onAcknowledge={acknowledge}
              onRecordResolution={recordResolution}
              onSendCopy={sendCopy}
              onLogNchUpdate={logNchUpdate}
            />
          </Section>

          {g.resolution ? (
            <Section heading={t("detail.headingResolution")}>
              <Card className="p-3 text-sm">{g.resolution}</Card>
            </Section>
          ) : null}

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={g.history} />
          </Section>
        </div>

        <SheetFooter>
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("detail.backToList")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
