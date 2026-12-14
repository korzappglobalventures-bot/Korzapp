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
import { getMockTrustCase, type TrustCase, type TrustHistoryEntry } from "./mock";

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
 * ../grievances/grievance-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminTrust");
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

function HistoryList({ history }: { history: TrustHistoryEntry[] }) {
  const t = useTranslations("adminTrust");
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

function SignalsList({ c }: { c: TrustCase }) {
  const t = useTranslations("adminTrust");
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p>
        {t("detail.contactLabel")}: {c.maskedContact}
      </p>
      <p>
        {t("detail.deviceLabel")}: {c.maskedDevice}
      </p>
      {c.orderNo ? (
        <p>
          {t("detail.orderLabel")}: {c.orderNo}
        </p>
      ) : null}
      {c.reviewExcerpt ? (
        <p>
          {t("detail.reviewLabel")}: {c.reviewExcerpt}
        </p>
      ) : null}
      <ul className="list-disc space-y-1 pl-5">
        {c.signals.map((s) => (
          <li key={s.code}>
            <span className="font-medium">{s.code}</span> — {s.detail}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function ActionsPanel({
  c,
  onFlag,
  onFreezeCod,
  onSuspendReviews,
  onDismiss,
}: {
  c: TrustCase;
  onFlag: (reason: string) => void;
  onFreezeCod: (reason: string) => void;
  onSuspendReviews: (reason: string) => void;
  onDismiss: (reason: string) => void;
}) {
  const t = useTranslations("adminTrust");
  const [flagOpen, setFlagOpen] = useState(false);
  const [codOpen, setCodOpen] = useState(false);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);

  const canDismiss = c.status !== "dismissed";

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setFlagOpen(true)}>
          {t("detail.flagAction")}
        </Button>
        {c.type === "cod_abuse" ? (
          <Button variant="outline" onClick={() => setCodOpen(true)}>
            {t("detail.freezeCodAction")}
          </Button>
        ) : null}
        {c.type === "fake_review" ? (
          <Button variant="outline" onClick={() => setReviewsOpen(true)}>
            {t("detail.suspendReviewsAction")}
          </Button>
        ) : null}
        {canDismiss ? (
          <Button variant="outline" onClick={() => setDismissOpen(true)}>
            {t("detail.dismissAction")}
          </Button>
        ) : null}
      </div>

      <ConfirmActionDialog
        open={flagOpen}
        title={t("detail.flagConfirmTitle")}
        description={t("detail.flagConfirmBody")}
        onCancel={() => setFlagOpen(false)}
        onConfirm={(reason) => {
          onFlag(reason);
          setFlagOpen(false);
        }}
      />
      <ConfirmActionDialog
        open={codOpen}
        title={t("detail.freezeCodConfirmTitle")}
        description={t("detail.freezeCodConfirmBody")}
        onCancel={() => setCodOpen(false)}
        onConfirm={(reason) => {
          onFreezeCod(reason);
          setCodOpen(false);
        }}
      />
      <ConfirmActionDialog
        open={reviewsOpen}
        title={t("detail.suspendReviewsConfirmTitle")}
        description={t("detail.suspendReviewsConfirmBody")}
        onCancel={() => setReviewsOpen(false)}
        onConfirm={(reason) => {
          onSuspendReviews(reason);
          setReviewsOpen(false);
        }}
      />
      <ConfirmActionDialog
        open={dismissOpen}
        title={t("detail.dismissConfirmTitle")}
        description={t("detail.dismissConfirmBody")}
        onCancel={() => setDismissOpen(false)}
        onConfirm={(reason) => {
          onDismiss(reason);
          setDismissOpen(false);
        }}
      />
    </>
  );
}

export function TrustDetailView({ caseId, onClose }: { caseId: string; onClose: () => void }) {
  const t = useTranslations("adminTrust");
  const [c, setC] = useState<TrustCase | null>(() => getMockTrustCase(caseId));

  const addHistory = (entry: Omit<TrustHistoryEntry, "id">): TrustHistoryEntry => ({
    id: crypto.randomUUID(),
    ...entry,
  });

  const applyStatus =
    (status: TrustCase["status"], kind: TrustHistoryEntry["kind"]) => (reason: string) => {
      setC((prev) => {
        if (!prev) return prev;
        const now = new Date().toISOString();
        return {
          ...prev,
          status,
          history: [
            addHistory({ kind, note: reason, by: "You (Admin)", at: now }),
            ...prev.history,
          ],
        };
      });
    };

  const flag = applyStatus("flagged", "flagged");
  const freezeCod = applyStatus("cod_frozen", "cod_frozen");
  const suspendReviews = applyStatus("reviews_suspended", "reviews_suspended");
  const dismiss = applyStatus("dismissed", "dismissed");

  if (!c) {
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
          <SheetTitle>{c.caseNo}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip
                  machine="trust_case"
                  status={c.status}
                  label={t(`status.trust_case.${c.status}`)}
                />
                <StatusChip
                  machine="trust_risk"
                  status={c.riskLevel}
                  label={t(`risk.${c.riskLevel}`)}
                />
                <span>{t(`type.${c.type}`)}</span>
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">{c.customerName ?? c.sellerName}</p>
          </Section>

          <Section heading={t("detail.headingSignals")}>
            <SignalsList c={c} />
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel
              c={c}
              onFlag={flag}
              onFreezeCod={freezeCod}
              onSuspendReviews={suspendReviews}
              onDismiss={dismiss}
            />
          </Section>

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={c.history} />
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
