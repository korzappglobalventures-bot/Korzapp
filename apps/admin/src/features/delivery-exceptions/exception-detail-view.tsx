import { ProofPhoto } from "./proof-photo";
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
  CheckCircle2,
  Circle,
  Field,
  NotFoundState,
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
  formatDateTime,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskForbidden, DeskLoadError, isForbidden } from "../shell/admin-page";
import { mapExceptionError, type ExceptionErrorKey } from "./errors";
import { useDeliveryExceptionDetail, useRetryDelivery, useUnlockDeliveryCode } from "./hooks";
import type { Detail, ExceptionAction } from "./schema";

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/** The mandatory-reason confirmation shared by every write action on this desk (same pattern as
 * ../grievances/grievance-detail-view.tsx's ActionDialog). One person decides: api.admin_retry_delivery and
 * api.admin_unlock_delivery_code apply at once and write an audit row under the caller; there is no second
 * reviewer step (migration 0107). */
function ConfirmActionDialog({
  action,
  busy,
  error,
  returnFocusTo,
  onCancel,
  onConfirm,
}: {
  action: ExceptionAction;
  busy: boolean;
  error: ExceptionErrorKey | null;
  /** The button that opened this dialog. An alert dialog with no trigger would otherwise drop focus on the page. */
  returnFocusTo: () => HTMLElement | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminDeliveryExceptions");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog open onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          returnFocusTo()?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t(`detail.confirmTitle.${action}`)}</AlertDialogTitle>
          <AlertDialogDescription>{t(`detail.confirmBody.${action}`)}</AlertDialogDescription>
        </AlertDialogHeader>
        {error ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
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
              maxLength={500}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("detail.auditNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("detail.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(e) => {
              e.preventDefault(); // stay open until the server answers
              const trimmed = reason.trim();
              if (trimmed.length < 3) {
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
            }}
          >
            {busy ? t("working") : t(`detail.confirmLabel.${action}`)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ActionsPanel({ ex }: { ex: Detail }) {
  const t = useTranslations("adminDeliveryExceptions");
  const retryMut = useRetryDelivery();
  const unlockMut = useUnlockDeliveryCode();
  const [chosen, setChosen] = useState<ExceptionAction | null>(null);
  const [error, setError] = useState<ExceptionErrorKey | null>(null);
  const openers = useRef(new Map<ExceptionAction, HTMLButtonElement>());

  if (ex.next.length === 0) {
    return <Alert variant="info">{t("detail.noActions")}</Alert>;
  }

  const run = async (reason: string) => {
    if (!chosen) return;
    setError(null);
    try {
      const mutation = chosen === "retry" ? retryMut : unlockMut;
      await mutation.mutateAsync({ shipmentId: ex.shipment_id, reason });
      setChosen(null);
    } catch (e) {
      setError(mapExceptionError(e));
    }
  };

  const busy = retryMut.isPending || unlockMut.isPending;

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {ex.next.map((action) => (
          <Button
            key={action}
            variant="outline"
            ref={(el) => {
              if (el) openers.current.set(action, el);
              else openers.current.delete(action);
            }}
            onClick={() => {
              setError(null);
              setChosen(action);
            }}
          >
            {t(`detail.action.${action}`)}
          </Button>
        ))}
      </div>
      {chosen ? (
        <ConfirmActionDialog
          key={chosen}
          action={chosen}
          busy={busy}
          error={error}
          returnFocusTo={() => openers.current.get(chosen) ?? null}
          onCancel={() => setChosen(null)}
          onConfirm={(reason) => void run(reason)}
        />
      ) : null}
    </>
  );
}

function CodeCard({ ex }: { ex: Detail }) {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  if (!ex.code) {
    return <Card className="p-3 text-sm text-muted-foreground">{t("detail.codeNone")}</Card>;
  }
  const locked = ex.code.locked_until != null;
  return (
    <Card className="space-y-1 p-3 text-sm">
      <p className="tabular-nums">
        {t("detail.codeAttempts", { count: ex.code.attempts, max: ex.code.max_attempts })}
      </p>
      {locked && ex.code.locked_until ? (
        <p className="font-medium text-destructive">
          {t("detail.codeLockedUntil", { when: formatDateTime(ex.code.locked_until, locale) })}
        </p>
      ) : null}
      {ex.code.verified_at ? (
        <p className="text-success">
          {t("detail.codeVerifiedAt", { when: formatDateTime(ex.code.verified_at, locale) })}
        </p>
      ) : null}
    </Card>
  );
}

function ProofCard({ ex }: { ex: Detail }) {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  if (!ex.proof) {
    return <Card className="p-3 text-sm text-muted-foreground">{t("detail.proofNone")}</Card>;
  }
  return (
    <Card className="space-y-1 p-3 text-sm">
      <div className="flex items-center gap-2">
        {ex.proof.gps_recorded ? (
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
        ) : (
          <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span>{ex.proof.gps_recorded ? t("detail.gpsCaptured") : t("detail.gpsMissing")}</span>
      </div>
      <div className="flex items-center gap-2">
        {ex.proof.has_photo ? (
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0 text-success" />
        ) : (
          <Circle aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span>{ex.proof.has_photo ? t("detail.photoAttached") : t("detail.photoMissing")}</span>
      </div>
      {ex.proof.has_photo ? <ProofPhoto shipmentId={ex.shipment_id} /> : null}
      {ex.proof.handed_to ? <p>{t("detail.handedTo", { who: ex.proof.handed_to })}</p> : null}
      {ex.proof.radius_check ? (
        <p className="text-muted-foreground">{t(`detail.radiusCheck.${ex.proof.radius_check}`)}</p>
      ) : null}
      <p className="text-muted-foreground tabular-nums">
        {formatDateTime(ex.proof.captured_at, locale)}
      </p>
    </Card>
  );
}

/** Staff words for a shipment status; an unknown one reads as words, never a code or a message key. */
function useShipmentLabel() {
  const t = useTranslations("adminDeliveryExceptions");
  return (status: string) =>
    t.has(`shipmentStatus.${status}` as never)
      ? t(`shipmentStatus.${status}` as never)
      : humaniseCode(status);
}

function Timeline({ ex }: { ex: Detail }) {
  const t = useTranslations("adminDeliveryExceptions");
  const label = useShipmentLabel();
  const locale = useLocale() === "hi" ? "hi" : "en";
  if (ex.timeline.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>;
  }
  return (
    <ol className="space-y-2">
      {ex.timeline.map((e, i) => (
        <li key={i} className="rounded-md border border-border p-2 text-sm">
          <p className="font-medium">
            {t("detail.moved", {
              from: e.from ? label(e.from) : t("detail.none"),
              to: label(e.to),
            })}
          </p>
          {e.reason_kind ? (
            <p className="text-xs font-medium text-muted-foreground">
              {t(`failureReasonKinds.${e.reason_kind}`)}
            </p>
          ) : null}
          {e.reason ? <p className="whitespace-pre-wrap">{e.reason}</p> : null}
          <p className="text-muted-foreground tabular-nums">{formatDateTime(e.at, locale)}</p>
        </li>
      ))}
    </ol>
  );
}

function Body({ ex }: { ex: Detail }) {
  const t = useTranslations("adminDeliveryExceptions");
  const label = useShipmentLabel();
  return (
    <div className="space-y-6">
      <Section
        heading={<StatusChip machine="shipment" status={ex.status} label={label(ex.status)} />}
      >
        <p className="text-sm text-muted-foreground">{ex.seller_name ?? t("detail.none")}</p>
        <p className="text-sm text-muted-foreground">{t(`deliveryMode.${ex.delivery_mode}`)}</p>
      </Section>
      <Section heading={t("detail.headingActions")}>
        <ActionsPanel ex={ex} />
      </Section>
      <Section heading={t("detail.headingCode")}>
        <CodeCard ex={ex} />
      </Section>
      <Section heading={t("detail.headingProof")}>
        <ProofCard ex={ex} />
      </Section>
      <Section heading={t("detail.headingHistory")}>
        <Timeline ex={ex} />
      </Section>
    </div>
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
  const q = useDeliveryExceptionDetail(exceptionId);
  const showSkeleton = useDelayed(q.isPending);

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader className="pr-10">
          {/* The title names the order once it is known; never the shipment id (operations-18). */}
          <SheetTitle className="tabular-nums">
            {q.data?.order_no
              ? t("detail.title", { orderNo: q.data.order_no })
              : t("detail.headingSummary")}
          </SheetTitle>
          <SheetDescription>{t("detail.description")}</SheetDescription>
        </SheetHeader>
        {q.isError ? (
          q.error.message === "not_found" ? (
            <NotFoundState
              title={t("notFound")}
              hint={t("notFoundHint")}
              headingLevel={3}
              back={
                <button
                  type="button"
                  className={buttonVariants({ variant: "outline" })}
                  onClick={onClose}
                >
                  {t("detail.backToList")}
                </button>
              }
            />
          ) : isForbidden(q.error) ? (
            <DeskForbidden headingLevel={3} />
          ) : (
            <DeskLoadError
              title={t("detail.loadError")}
              headingLevel={3}
              onRetry={() => void q.refetch()}
              retrying={q.isRefetching}
            />
          )
        ) : q.isPending ? (
          showSkeleton ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : null
        ) : (
          <Body ex={q.data} />
        )}
        <SheetFooter className="sticky -bottom-6 z-10 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3">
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
