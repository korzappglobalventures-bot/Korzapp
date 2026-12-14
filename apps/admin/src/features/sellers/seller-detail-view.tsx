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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusChip,
  Textarea,
  buttonVariants,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { GstThresholdBadge, VerifiedMakerBadge } from "./sellers-view";
import { getMockSeller, isGstThresholdAlert, type Seller, type SellerHistoryEntry } from "./mock";

const LOCALE = "en" as const;

type ActionFlow = "issue_warning" | "put_on_hold" | "suspend" | "verify_maker";

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../returns/return-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminSellers");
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

function HistoryList({ history }: { history: SellerHistoryEntry[] }) {
  const t = useTranslations("adminSellers");
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p className="font-medium">{t(`detail.historyKind.${h.kind}`)}</p>
          <p>{h.reason}</p>
          <p className="text-muted-foreground tabular-nums">
            {h.by} · {formatDateTime(h.at, LOCALE)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function ActionsPanel({
  s,
  onApply,
}: {
  s: Seller;
  onApply: (flow: ActionFlow, reason: string) => void;
}) {
  const t = useTranslations("adminSellers");
  const [flow, setFlow] = useState<ActionFlow | null>(null);
  const closeFlow = () => setFlow(null);

  const canIssueWarning = s.status !== "suspended" && s.status !== "closed";
  const canPutOnHold = s.status !== "on_hold" && s.status !== "suspended" && s.status !== "closed";
  const canSuspend = s.status !== "suspended" && s.status !== "closed";
  const canVerifyMaker = !s.verifiedMaker;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {canIssueWarning ? (
          <Button variant="outline" onClick={() => setFlow("issue_warning")}>
            {t("detail.issueWarning")}
          </Button>
        ) : null}
        {canPutOnHold ? (
          <Button variant="outline" onClick={() => setFlow("put_on_hold")}>
            {t("detail.putOnHold")}
          </Button>
        ) : null}
        {canSuspend ? (
          <Button variant="outline" onClick={() => setFlow("suspend")}>
            {t("detail.suspendSeller")}
          </Button>
        ) : null}
        {canVerifyMaker ? (
          <Button variant="outline" onClick={() => setFlow("verify_maker")}>
            {t("detail.verifyMaker")}
          </Button>
        ) : null}
      </div>

      <ConfirmActionDialog
        open={flow === "issue_warning"}
        title={t("detail.issueWarningTitle")}
        description={t("detail.issueWarningBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("issue_warning", reason);
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow === "put_on_hold"}
        title={t("detail.putOnHoldTitle")}
        description={t("detail.putOnHoldBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("put_on_hold", reason);
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow === "suspend"}
        title={t("detail.suspendSellerTitle")}
        description={t("detail.suspendSellerBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("suspend", reason);
          closeFlow();
        }}
      />
      <ConfirmActionDialog
        open={flow === "verify_maker"}
        title={t("detail.verifyMakerTitle")}
        description={t("detail.verifyMakerBody")}
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("verify_maker", reason);
          closeFlow();
        }}
      />
    </>
  );
}

function useSellerStatusLabel() {
  const ordersT = useTranslations("orders");
  return (status: string) => {
    const key = `status.seller.${status}`;
    return ordersT.has(key as never) ? ordersT(key as never) : status;
  };
}

export function SellerDetailView({ sellerId, onClose }: { sellerId: string; onClose: () => void }) {
  const t = useTranslations("adminSellers");
  const statusLabel = useSellerStatusLabel();
  const [s, setS] = useState<Seller | null>(() => getMockSeller(sellerId));

  const applyAction = (flow: ActionFlow, reason: string) => {
    setS((prev) => {
      if (!prev) return prev;
      const entry = (kind: SellerHistoryEntry["kind"]): SellerHistoryEntry => ({
        id: crypto.randomUUID(),
        kind,
        reason,
        by: "You (Admin)",
        at: new Date().toISOString(),
      });
      switch (flow) {
        case "issue_warning":
          return { ...prev, status: "warned", history: [entry("warning"), ...prev.history] };
        case "put_on_hold":
          return { ...prev, status: "on_hold", history: [entry("on_hold"), ...prev.history] };
        case "suspend":
          return { ...prev, status: "suspended", history: [entry("suspended"), ...prev.history] };
        case "verify_maker":
          return {
            ...prev,
            verifiedMaker: true,
            makerBadgeValidTo: new Date(Date.now() + 365 * 86_400_000).toISOString(),
            history: [entry("maker_verified"), ...prev.history],
          };
      }
    });
  };

  if (!s) {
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

  const masked = (last4: string | null) =>
    last4 === null ? t("detail.notApplicable") : t("detail.masked", { last4 });

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle>{s.displayName}</SheetTitle>
          </div>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip machine="seller" status={s.status} label={statusLabel(s.status)} />
                {s.verifiedMaker ? <VerifiedMakerBadge /> : null}
                {isGstThresholdAlert(s) ? <GstThresholdBadge pct={s.gstThresholdPct ?? 0} /> : null}
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">{s.legalName}</p>
            <p className="text-sm text-muted-foreground">
              {s.homeCity} · {t(`segment.${s.segment}`)}
            </p>
          </Section>

          <Section heading={t("detail.headingIdentifiers")}>
            <Card className="space-y-1 p-3 text-sm">
              <p>
                {t("detail.gstin")}: {masked(s.gstinLast4)}
              </p>
              <p>
                {t("detail.udyam")}: {masked(s.udyamLast4)}
              </p>
              <p>
                {t("detail.pan")}: {masked(s.panLast4)}
              </p>
              <p>
                {t("detail.bank")}: {masked(s.bankLast4)}
              </p>
            </Card>
          </Section>

          <Section heading={t("detail.headingMaker")}>
            {s.verifiedMaker ? (
              <Card className="space-y-1 p-3 text-sm">
                <VerifiedMakerBadge />
                {s.makerBadgeValidTo ? (
                  <p className="text-muted-foreground tabular-nums">
                    {t("detail.badgeValidTo", {
                      date: formatDateTime(s.makerBadgeValidTo, LOCALE),
                    })}
                  </p>
                ) : null}
              </Card>
            ) : (
              <p className="text-sm text-muted-foreground">{t("detail.notVerified")}</p>
            )}
          </Section>

          <Section heading={t("detail.headingCommission")}>
            {s.commissionOverride === null ? (
              <p className="text-sm text-muted-foreground">{t("detail.noOverride")}</p>
            ) : (
              <Card className="space-y-1 p-3 text-sm">
                <p className="font-medium">{s.commissionOverride.label}</p>
                <p className="tabular-nums">
                  {t("detail.overrideRate", {
                    pct: (s.commissionOverride.rateBps / 100).toFixed(2),
                  })}
                </p>
                <p className="text-muted-foreground">
                  {t("detail.overrideApprovedBy", { name: s.commissionOverride.approvedBy })}
                </p>
              </Card>
            )}
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel s={s} onApply={applyAction} />
          </Section>

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={s.history} />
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
