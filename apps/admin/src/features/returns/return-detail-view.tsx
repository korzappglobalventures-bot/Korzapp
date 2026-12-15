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
import { DisputedBadge } from "./returns-view";
import {
  getMockReturn,
  isRefundSlaAlerting,
  isRefundSlaBreached,
  type ClaimAgainst,
  type QcOutcome,
  type ReturnHistoryEntry,
  type ReturnRequest,
} from "./mock";

const LOCALE = "en" as const;
const selectClass =
  "h-11 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

type ActionFlow =
  | { kind: "record_qc"; step: "form" | "confirm"; outcome: QcOutcome }
  | { kind: "allocate_cost"; step: "form" | "confirm"; against: ClaimAgainst }
  | { kind: "approve_refund" }
  | { kind: "escalate_dispute" }
  | { kind: "cancel_return" };

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function RefundSlaLine({ r }: { r: ReturnRequest }) {
  const t = useTranslations("adminReturns");
  const [now] = useState(() => Date.now());
  if (r.refundDueAt === null) {
    return <span className="text-muted-foreground">{t("sla.notStarted")}</span>;
  }
  const breached = isRefundSlaBreached(r, now);
  const alerting = isRefundSlaAlerting(r, now);
  const hours = Math.round(Math.abs(Date.parse(r.refundDueAt) - now) / 3_600_000);
  return (
    <span
      className={cn(
        "tabular-nums",
        breached
          ? "font-medium text-destructive"
          : alerting
            ? "font-medium text-warning"
            : undefined,
      )}
    >
      {breached ? t("sla.breached", { hours }) : t("sla.due", { hours })}
    </span>
  );
}

function HistoryList({ history }: { history: ReturnHistoryEntry[] }) {
  const t = useTranslations("adminReturns");
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p>{t("detail.historyEntry", { summary: h.action, reason: h.reason })}</p>
          <p className="text-muted-foreground tabular-nums">{formatDateTime(h.at, LOCALE)}</p>
        </li>
      ))}
    </ul>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../delivery-exceptions/exception-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminReturns");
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
  r,
  onApply,
}: {
  r: ReturnRequest;
  onApply: (action: string, reason: string, detail: string, patch: Partial<ReturnRequest>) => void;
}) {
  const t = useTranslations("adminReturns");
  const [flow, setFlow] = useState<ActionFlow | null>(null);
  const closeFlow = () => setFlow(null);

  const canRecordQc = r.status === "return_picked_up";
  const canAllocateCost = r.status === "qc_failed_claim" && r.claim?.status === "open";
  const canApproveRefund =
    r.status === "qc_passed" || (r.claim !== null && r.claim.status === "approved");
  const canEscalateDispute =
    !r.disputed && r.status !== "refunded" && r.status !== "return_cancelled";
  const canCancelReturn =
    r.status === "return_requested" ||
    r.status === "pickup_scheduled" ||
    r.status === "dropoff_pending";

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canRecordQc ? (
          <Button
            variant="outline"
            onClick={() => setFlow({ kind: "record_qc", step: "form", outcome: "pass" })}
          >
            {t("detail.recordQc")}
          </Button>
        ) : null}
        {canAllocateCost ? (
          <Button
            variant="outline"
            onClick={() => setFlow({ kind: "allocate_cost", step: "form", against: "seller" })}
          >
            {t("detail.allocateCost")}
          </Button>
        ) : null}
        {canApproveRefund ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "approve_refund" })}>
            {t("detail.approveRefund")}
          </Button>
        ) : null}
        {canEscalateDispute ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "escalate_dispute" })}>
            {t("detail.escalateDispute")}
          </Button>
        ) : null}
        {canCancelReturn ? (
          <Button variant="outline" onClick={() => setFlow({ kind: "cancel_return" })}>
            {t("detail.cancelReturn")}
          </Button>
        ) : null}
      </div>

      {/* Record QC: pick the outcome, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "record_qc" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.recordQcTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "record_qc" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("detail.qcOutcomeLabel")}>
                {(c) => (
                  <select
                    {...c}
                    className={selectClass}
                    value={flow.outcome}
                    onChange={(e) => setFlow({ ...flow, outcome: e.target.value as QcOutcome })}
                  >
                    {(["pass", "fail", "partial"] as const).map((o) => (
                      <option key={o} value={o}>
                        {t(`qcOutcome.${o}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">{t("detail.recordQcContinue")}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "record_qc" ? (
        <ConfirmActionDialog
          open={flow.step === "confirm"}
          title={t("detail.recordQcConfirmTitle", { outcome: t(`qcOutcome.${flow.outcome}`) })}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const nextStatus = flow.outcome === "pass" ? "qc_passed" : "qc_failed_claim";
            onApply(
              "record_qc",
              reason,
              t("detail.appliedRecordQc", { outcome: t(`qcOutcome.${flow.outcome}`) }),
              {
                status: nextStatus,
                qc: {
                  checkedBy: "staff",
                  outcome: flow.outcome,
                  restockable: flow.outcome !== "fail",
                  otpVerified: r.pickupBy !== "shop",
                  photoProof: true,
                  gpsCaptured: r.pickupBy === "partner",
                },
                ...(nextStatus === "qc_failed_claim"
                  ? {
                      claim: {
                        claimType: "qc_fail",
                        against: "seller",
                        status: "open",
                        amountPaise: 0,
                      },
                    }
                  : {}),
              },
            );
            closeFlow();
          }}
        />
      ) : null}

      {/* Allocate cost: pick who bears it, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "allocate_cost" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.allocateCostTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "allocate_cost" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("detail.costAgainstLabel")}>
                {(c) => (
                  <select
                    {...c}
                    className={selectClass}
                    value={flow.against}
                    onChange={(e) => setFlow({ ...flow, against: e.target.value as ClaimAgainst })}
                  >
                    {(["seller", "platform"] as const).map((a) => (
                      <option key={a} value={a}>
                        {t(`costAgainst.${a}`)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">{t("detail.allocateCostContinue")}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "allocate_cost" ? (
        <ConfirmActionDialog
          open={flow.step === "confirm"}
          title={t("detail.allocateCostConfirmTitle", {
            against: t(`costAgainst.${flow.against}`),
          })}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const against = flow.against;
            onApply(
              "allocate_cost",
              reason,
              t("detail.appliedAllocateCost", { against: t(`costAgainst.${against}`) }),
              r.claim ? { claim: { ...r.claim, against, status: "approved" } } : {},
            );
            closeFlow();
          }}
        />
      ) : null}

      {/* The remaining actions need no extra data, straight to the reason confirmation. */}
      <ConfirmActionDialog
        open={flow?.kind === "approve_refund"}
        title={t("detail.approveRefundTitle")}
        description={t("detail.approveRefundBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("approve_refund", reason, t("detail.appliedApproveRefund"), {
            status: "refunded",
          });
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow?.kind === "escalate_dispute"}
        title={t("detail.escalateDisputeTitle")}
        description={t("detail.escalateDisputeBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("escalate_dispute", reason, t("detail.appliedEscalateDispute"), {
            disputed: true,
          });
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow?.kind === "cancel_return"}
        title={t("detail.cancelReturnTitle")}
        description={t("detail.cancelReturnBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("cancel_return", reason, t("detail.appliedCancelReturn"), {
            status: "return_cancelled",
          });
          closeFlow();
        }}
      />
    </>
  );
}

export function ReturnDetailView({ returnId, onClose }: { returnId: string; onClose: () => void }) {
  const t = useTranslations("adminReturns");
  const [r, setR] = useState<ReturnRequest | null>(() => getMockReturn(returnId));

  const applyAction = (
    action: string,
    reason: string,
    detail: string,
    patch: Partial<ReturnRequest>,
  ) => {
    setR((prev) =>
      prev
        ? {
            ...prev,
            ...patch,
            history: [
              {
                id: crypto.randomUUID(),
                action: detail,
                reason,
                at: new Date().toISOString(),
                actor: "staff",
              },
              ...prev.history,
            ],
          }
        : prev,
    );
  };

  if (!r) {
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

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle>{t("detail.headingSummary")}</SheetTitle>
            <span className="tabular-nums">{r.orderNo}</span>
          </div>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip
                  machine="return"
                  status={r.status}
                  label={t(`returnStatus.${r.status}`)}
                />
                {r.disputed ? <DisputedBadge /> : null}
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">
              {r.sellerName} · {r.customerName}
            </p>
            <p className="text-sm">
              <RefundSlaLine r={r} />
            </p>
            <p className="text-sm text-muted-foreground tabular-nums">
              {formatDateTime(r.openedAt, LOCALE)}
            </p>
          </Section>

          <Section heading={t("detail.headingReason")}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="font-medium">{r.itemName}</p>
              <p className="text-muted-foreground">{t("detail.qty", { count: r.qty })}</p>
              <p>{r.reasonText}</p>
              {r.isChangeOfMind ? (
                <p className="text-muted-foreground">{t("detail.changeOfMind")}</p>
              ) : null}
            </Card>
          </Section>

          <Section heading={t("detail.headingPickup")}>
            <Card className="space-y-2 p-3 text-sm">
              {r.pickedUpAt === null ? (
                <p className="text-muted-foreground">{t("detail.pickupPending")}</p>
              ) : (
                <>
                  <p>
                    {t("detail.pickedUpAt", { when: formatDateTime(r.pickedUpAt, LOCALE) })}
                    {r.pickupBy ? ` · ${t(`pickupBy.${r.pickupBy}`)}` : ""}
                  </p>
                  <div className="flex items-center gap-2">
                    {r.qc?.otpVerified ? (
                      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
                    ) : (
                      <Circle
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                    <span>{t("detail.otpVerified")}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.qc?.gpsCaptured ? (
                      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
                    ) : (
                      <Circle
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                    <span>{t("detail.gpsCaptured")}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.qc?.photoProof ? (
                      <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
                    ) : (
                      <Circle
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                    <span>{t("detail.photoProof")}</span>
                  </div>
                </>
              )}
            </Card>
          </Section>

          <Section heading={t("detail.headingQc")}>
            {r.qc === null ? (
              <p className="text-sm text-muted-foreground">{t("detail.qcPending")}</p>
            ) : (
              <Card className="space-y-1 p-3 text-sm">
                <StatusChip
                  machine="qc_result"
                  status={r.qc.outcome}
                  label={t(`qcOutcome.${r.qc.outcome}`)}
                />
                <p className="text-muted-foreground">{t(`checkedBy.${r.qc.checkedBy}`)}</p>
                <p className="text-muted-foreground">
                  {r.qc.restockable ? t("detail.restockable") : t("detail.notRestockable")}
                </p>
              </Card>
            )}
          </Section>

          <Section heading={t("detail.headingClaim")}>
            {r.claim === null ? (
              <p className="text-sm text-muted-foreground">{t("detail.noClaim")}</p>
            ) : (
              <Card className="space-y-1 p-3 text-sm">
                <StatusChip
                  machine="claim"
                  status={r.claim.status}
                  label={t(`claimStatus.${r.claim.status}`)}
                />
                <p className="text-muted-foreground">
                  {t("detail.costAgainst", { against: t(`costAgainst.${r.claim.against}`) })}
                </p>
                <p className="tabular-nums">
                  {t("detail.claimAmount", { amount: (r.claim.amountPaise / 100).toFixed(2) })}
                </p>
              </Card>
            )}
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel r={r} onApply={applyAction} />
          </Section>

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={r.history} />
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
