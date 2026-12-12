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
  CheckCircle2,
  Circle,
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
import { ResolutionBadge } from "./delivery-exceptions-view";
import {
  REASSIGN_MODES,
  getMockException,
  isSlaBreached,
  type DeliveryException,
  type DeliveryMode,
  type ExceptionHistoryEntry,
} from "./mock";

const LOCALE = "en" as const;
const selectClass = "h-11 w-full rounded-md border border-border bg-background px-3 text-sm md:h-9";

type ActionFlow =
  | { kind: "mark_resolved" }
  | { kind: "escalate" }
  | { kind: "unlock_otp" }
  | { kind: "initiate_rto" }
  | { kind: "reassign_partner"; step: "form" | "confirm"; draft: DeliveryMode };

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function SlaLine({ ex }: { ex: DeliveryException }) {
  const t = useTranslations("adminDeliveryExceptions");
  const [now] = useState(() => Date.now());
  const breached = isSlaBreached(ex, now);
  const hours = Math.round(Math.abs(new Date(ex.sla_due_at).getTime() - now) / 3_600_000);
  return (
    <span className={cn("tabular-nums", breached ? "font-medium text-destructive" : undefined)}>
      {breached ? t("slaBreached", { hours }) : t("slaDue", { hours })}
    </span>
  );
}

function HistoryList({ history }: { history: ExceptionHistoryEntry[] }) {
  const t = useTranslations("adminDeliveryExceptions");
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p>{t("detail.historyEntry", { summary: h.detail, reason: h.reason })}</p>
          <p className="text-muted-foreground tabular-nums">{formatDateTime(h.at, LOCALE)}</p>
        </li>
      ))}
    </ul>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../order-detail/order-detail-view.tsx's ConfirmOverrideDialog). */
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
  const t = useTranslations("adminDeliveryExceptions");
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

function ActionsPanel({
  ex,
  onApply,
}: {
  ex: DeliveryException;
  onApply: (
    action: ExceptionHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<DeliveryException>,
  ) => void;
}) {
  const t = useTranslations("adminDeliveryExceptions");
  const [flow, setFlow] = useState<ActionFlow | null>(null);
  const closeFlow = () => setFlow(null);
  const open = ex.resolution === "open";

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {open ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "mark_resolved" })}>
            {t("detail.markResolved")}
          </Button>
        ) : null}
        {open ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "escalate" })}>
            {t("detail.escalate")}
          </Button>
        ) : null}
        {open ? (
          <Button
            variant="outline"
            onClick={() =>
              setFlow({ kind: "reassign_partner", step: "form", draft: ex.delivery_mode })
            }
          >
            {t("detail.reassignPartner")}
          </Button>
        ) : null}
        {ex.otp_locked ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "unlock_otp" })}>
            {t("detail.unlockOtp")}
          </Button>
        ) : null}
        {open ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "initiate_rto" })}>
            {t("detail.initiateRto")}
          </Button>
        ) : null}
      </div>

      {/* Reassign delivery: pick the new mode, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "reassign_partner" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.reassignPartnerTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "reassign_partner" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("detail.newModeLabel")}>
                {(c) => (
                  <select
                    {...c}
                    className={selectClass}
                    value={flow.draft}
                    onChange={(e) => setFlow({ ...flow, draft: e.target.value as DeliveryMode })}
                  >
                    {REASSIGN_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`deliveryMode.${m}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">{t("detail.reassignPartnerContinue")}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "reassign_partner" ? (
        <ConfirmActionDialog
          open={flow.step === "confirm"}
          title={t("detail.reassignPartnerConfirmTitle", {
            mode: t(`deliveryMode.${flow.draft}`),
          })}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const modeLabel = t(`deliveryMode.${flow.draft}`);
            onApply(
              "reassign_partner",
              reason,
              t("detail.appliedReassignPartner", { mode: modeLabel }),
              { delivery_mode: flow.draft },
            );
            closeFlow();
          }}
        />
      ) : null}

      {/* The remaining actions need no extra data, straight to the reason confirmation. */}
      <ConfirmActionDialog
        open={flow?.kind === "mark_resolved"}
        title={t("detail.markResolvedTitle")}
        description={t("detail.markResolvedBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("mark_resolved", reason, t("detail.appliedMarkResolved"), {
            resolution: "resolved",
          });
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow?.kind === "escalate"}
        title={t("detail.escalateTitle")}
        description={t("detail.escalateBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("escalate", reason, t("detail.appliedEscalate"), { resolution: "escalated" });
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow?.kind === "unlock_otp"}
        title={t("detail.unlockOtpTitle")}
        description={t("detail.unlockOtpBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("unlock_otp", reason, t("detail.appliedUnlockOtp"), {
            otp_attempts: 0,
            otp_locked: false,
          });
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow?.kind === "initiate_rto"}
        title={t("detail.initiateRtoTitle")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("initiate_rto", reason, t("detail.appliedInitiateRto"), {
            resolution: "resolved",
          });
          closeFlow();
        }}
      />
    </>
  );
}

export function ExceptionDetailView({
  exceptionId,
  onClose,
}: {
  exceptionId: string;
  onClose: () => void;
}) {
  const t = useTranslations("adminDeliveryExceptions");
  const [ex, setEx] = useState<DeliveryException | undefined>(() => getMockException(exceptionId));

  const applyAction = (
    action: ExceptionHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<DeliveryException>,
  ) => {
    setEx((prev) =>
      prev
        ? {
            ...prev,
            ...patch,
            history: [
              { id: crypto.randomUUID(), action, reason, detail, at: new Date().toISOString() },
              ...prev.history,
            ],
          }
        : prev,
    );
  };

  if (!ex) {
    return (
      <Sheet open onOpenChange={(next) => !next && onClose()}>
        <SheetContent side="right" className="sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{t("detail.headingSummary")}</SheetTitle>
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

  const otpEligible = ex.delivery_mode === "SELF" || ex.delivery_mode === "PICKUP";

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle>{t("detail.headingSummary")}</SheetTitle>
            <span className="tabular-nums">{ex.order_no}</span>
          </div>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip machine="shipment" status={ex.kind} label={t(`kinds.${ex.kind}`)} />
                <ResolutionBadge resolution={ex.resolution} />
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">{ex.seller_name}</p>
            <p className="text-sm text-muted-foreground">{t(`deliveryMode.${ex.delivery_mode}`)}</p>
            <p className="text-sm">
              <SlaLine ex={ex} />
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {formatDateTime(ex.opened_at, LOCALE)}
            </p>
          </Section>

          <Section heading={t("detail.headingOtp")}>
            <Card className="space-y-1 p-3 text-sm">
              {otpEligible ? (
                <>
                  <p className="tabular-nums">
                    {t("detail.otpAttempts", { count: ex.otp_attempts })}
                  </p>
                  {ex.otp_locked ? (
                    <p className="font-medium text-destructive">{t("detail.otpLocked")}</p>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground">{t("detail.otpNotApplicable")}</p>
              )}
            </Card>
          </Section>

          <Section heading={t("detail.headingGps")}>
            <Card className="flex items-center gap-2 p-3 text-sm">
              {ex.gps_captured_at ? (
                <>
                  <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
                  <span>
                    {t("detail.gpsCaptured", { when: formatDateTime(ex.gps_captured_at, LOCALE) })}
                  </span>
                </>
              ) : (
                <>
                  <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="text-muted-foreground">{t("detail.gpsMissing")}</span>
                </>
              )}
            </Card>
          </Section>

          <Section heading={t("detail.headingPhoto")}>
            <Card className="flex items-center gap-2 p-3 text-sm">
              {ex.photo_proof ? (
                <>
                  <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
                  <span>{t("detail.photoAttached")}</span>
                </>
              ) : (
                <>
                  <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="text-muted-foreground">{t("detail.photoMissing")}</span>
                </>
              )}
            </Card>
          </Section>

          <Section heading={t("detail.headingAttempts")}>
            <ol className="space-y-2">
              {ex.attempts.map((a) => (
                <li key={a.at} className="rounded-md border border-border p-2 text-sm">
                  <p>{a.note}</p>
                  <p className="text-muted-foreground tabular-nums">
                    {formatDateTime(a.at, LOCALE)}
                  </p>
                </li>
              ))}
            </ol>
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel ex={ex} onApply={applyAction} />
          </Section>

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={ex.history} />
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
