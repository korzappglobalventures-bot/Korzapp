import {
  Alert,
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
  Skeleton,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { mapGrievanceError, type GrievanceErrorKey } from "./errors";
import { useGrievanceAction, useGrievanceDetail } from "./hooks";
import type { Detail, GrievanceAction } from "./schema";

/** Target status to the RPC that reaches it. */
const ACTION_FOR: Record<string, GrievanceAction> = {
  acknowledged: "acknowledge",
  investigating: "investigate",
  resolved: "resolve",
  rejected: "reject",
  escalated: "escalate",
};
const ORDER: GrievanceAction[] = ["acknowledge", "investigate", "resolve", "escalate", "reject"];

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/** One confirmation per step. A step whose edge needs a reason (resolve, reject, escalate, return from
 * escalated) also collects it here; acknowledge and start-investigating only confirm. */
function ActionDialog({
  action,
  needsText,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  action: GrievanceAction;
  needsText: boolean;
  busy: boolean;
  error: GrievanceErrorKey | null;
  onCancel: () => void;
  onConfirm: (text: string) => void;
}) {
  const t = useTranslations("adminGrievances");
  const [text, setText] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog open onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`detail.confirmTitle.${action}` as never)}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(`detail.confirmBody.${action}` as never)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
        {needsText ? (
          <Field
            label={t(`detail.textLabel.${action}` as never)}
            hint={t("detail.textHint")}
            error={showError ? t("detail.textRequired") : undefined}
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={text}
                maxLength={4000}
                onChange={(e) => {
                  setText(e.target.value);
                  setShowError(false);
                }}
              />
            )}
          </Field>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("detail.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(e) => {
              e.preventDefault(); // stay open until the server answers
              const trimmed = text.trim();
              if (needsText && trimmed === "") {
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
            }}
          >
            {busy ? t("working") : t("detail.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ActionsPanel({ g }: { g: Detail }) {
  const t = useTranslations("adminGrievances");
  const act = useGrievanceAction();
  const [chosen, setChosen] = useState<{ action: GrievanceAction; needsText: boolean } | null>(
    null,
  );
  const [error, setError] = useState<GrievanceErrorKey | null>(null);

  const legal = g.next
    .map((n) => ({ action: ACTION_FOR[n.to], needsText: n.requires_reason }))
    .filter((n): n is { action: GrievanceAction; needsText: boolean } => !!n.action)
    .sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action));
  if (legal.length === 0) return <Alert variant="info">{t("detail.final")}</Alert>;

  const run = async (text: string) => {
    if (!chosen) return;
    setError(null);
    try {
      await act.mutateAsync({ id: g.id, version: g.version, action: chosen.action, text });
      setChosen(null);
    } catch (e) {
      setError(mapGrievanceError(e));
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {legal.map(({ action, needsText }) => (
          <Button
            key={action}
            variant="outline"
            onClick={() => {
              setError(null);
              setChosen({ action, needsText });
            }}
          >
            {t(`detail.action.${action}` as never)}
          </Button>
        ))}
      </div>
      {chosen ? (
        <ActionDialog
          key={chosen.action}
          action={chosen.action}
          needsText={chosen.needsText}
          busy={act.isPending}
          error={error}
          onCancel={() => setChosen(null)}
          onConfirm={(text) => void run(text)}
        />
      ) : null}
    </>
  );
}

function SlaBreakdown({ g }: { g: Detail }) {
  const t = useTranslations("adminGrievances");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <Card className="space-y-2 p-3 text-sm">
      <p className={cn(g.ack_overdue && "font-medium text-destructive")}>
        {t("detail.ackDueLine", { when: formatDateTime(g.acknowledge_due_at, locale) })}
        {g.ack_overdue ? ` · ${t("detail.overdue")}` : ""}
        {g.acknowledged_at
          ? ` · ${t("detail.ackedOnLine", { when: formatDateTime(g.acknowledged_at, locale) })}`
          : ""}
      </p>
      <p className={cn(g.resolve_overdue && "font-medium text-destructive")}>
        {t("detail.resolveDueLine", { when: formatDateTime(g.resolve_due_at, locale) })}
        {g.resolve_overdue ? ` · ${t("detail.overdue")}` : ""}
        {g.resolved_at
          ? ` · ${t("detail.closedOnLine", { when: formatDateTime(g.resolved_at, locale) })}`
          : ""}
      </p>
      <p className="text-muted-foreground">
        {g.copy_sent_at
          ? t("detail.copySentLine", { when: formatDateTime(g.copy_sent_at, locale) })
          : t("detail.copyNotSent")}
      </p>
    </Card>
  );
}

function Body({ g }: { g: Detail }) {
  const t = useTranslations("adminGrievances");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <div className="space-y-6">
      <Section
        heading={
          <StatusChip
            machine="grievance"
            status={g.status}
            label={t(`status.grievance.${g.status}` as never)}
          />
        }
      >
        <Card className="space-y-1 p-3 text-sm">
          <p>
            {t("detail.complainantLabel")}: {g.complainant_name}
            {g.registered ? ` · ${t("detail.registered")}` : ""}
          </p>
          <p>
            {t("detail.contactLabel")}:{" "}
            <span className="tabular-nums">{g.complainant_contact}</span>
          </p>
          <p>
            {t("detail.againstLabel")}: {t(`against.${g.against_type}` as never)}
            {g.seller_name ? ` · ${g.seller_name}` : ""}
          </p>
          <p>
            {t("detail.orderLabel")}: {g.order_no ?? t("detail.none")}
          </p>
          <p>
            {t("detail.sourceLabel")}: {t(`source.${g.source}` as never)}
            {g.nch_reference ? ` · ${g.nch_reference}` : ""}
          </p>
          <p className="text-xs text-muted-foreground">{t("detail.auditNote")}</p>
        </Card>
      </Section>

      <Section heading={t("detail.headingComplaint")}>
        <Card className="whitespace-pre-wrap p-3 text-sm">{g.description}</Card>
      </Section>

      <Section heading={t("detail.headingSla")}>
        <SlaBreakdown g={g} />
      </Section>

      <Section heading={t("detail.headingActions")}>
        <ActionsPanel g={g} />
      </Section>

      {g.resolution ? (
        <Section
          heading={
            g.status === "rejected"
              ? t("detail.headingRejectedReason")
              : t("detail.headingResolution")
          }
        >
          <Card className="whitespace-pre-wrap p-3 text-sm">{g.resolution}</Card>
        </Section>
      ) : null}

      <Section heading={t("detail.headingHistory")}>
        {g.trail.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {g.trail.map((e, i) => (
              <li key={i} className="rounded-md border border-border p-2 text-sm">
                <p className="font-medium">
                  {t("detail.moved", {
                    from: t(`status.grievance.${e.from ?? "received"}` as never),
                    to: t(`status.grievance.${e.to ?? "received"}` as never),
                  })}
                </p>
                {e.reason ? <p className="whitespace-pre-wrap">{e.reason}</p> : null}
                <p className="text-muted-foreground tabular-nums">{formatDateTime(e.at, locale)}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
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
  // Opening a grievance is audited on the server (it shows the complainant's contact), so the hook does not refetch on focus.
  const q = useGrievanceDetail(grievanceId);
  const showSkeleton = useDelayed(q.isPending);
  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{q.data ? q.data.grievance_no : t("detail.heading")}</SheetTitle>
          <SheetDescription>{t("detail.description")}</SheetDescription>
        </SheetHeader>
        {q.isError ? (
          <div className="space-y-3">
            <Alert variant="error">
              {t(
                q.error.message === "forbidden"
                  ? "forbidden"
                  : q.error.message === "not_found"
                    ? "notFound"
                    : "loadError",
              )}
            </Alert>
            <Button variant="outline" onClick={() => void q.refetch()}>
              {t("retry")}
            </Button>
          </div>
        ) : q.isPending ? (
          showSkeleton ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : null
        ) : (
          <Body g={q.data} />
        )}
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
