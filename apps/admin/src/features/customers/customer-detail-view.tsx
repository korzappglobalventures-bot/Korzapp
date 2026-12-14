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
import { getMockCustomer, type CustomerDetail } from "./mock";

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
 * ../trust/trust-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminCustomers");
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

/** DESIGN.md section 3.7: a typed confirmation for a dangerous action on top of the usual
 * mandatory reason, used here for Block/Suspend and for triggering DPDP erasure. */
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
  const t = useTranslations("adminCustomers");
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
          label={t("detail.typedConfirmLabel", { phrase: confirmPhrase })}
          error={
            showTypedError ? t("detail.typedConfirmRequired", { phrase: confirmPhrase }) : undefined
          }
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
          label={t("detail.reasonLabel")}
          hint={t("detail.reasonHint")}
          error={showReasonError ? t("detail.reasonRequired") : undefined}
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
        <p className="text-sm text-muted-foreground">{t("detail.makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("detail.cancel")}</AlertDialogCancel>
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
            {t("detail.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const BLOCK_PHRASE = "BLOCK";
const ERASE_PHRASE = "ERASE";

function ActionsPanel({
  d,
  onBlock,
  onClearFraudFlag,
  onExport,
  onErase,
}: {
  d: CustomerDetail;
  onBlock: (reason: string) => void;
  onClearFraudFlag: (reason: string) => void;
  onExport: (reason: string) => void;
  onErase: (reason: string) => void;
}) {
  const t = useTranslations("adminCustomers");
  const [blockOpen, setBlockOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [eraseOpen, setEraseOpen] = useState(false);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {d.accountStatus !== "suspended" && d.accountStatus !== "erased" ? (
          <Button variant="outline" onClick={() => setBlockOpen(true)}>
            {t("detail.blockAction")}
          </Button>
        ) : null}
        {d.fraudFlag ? (
          <Button variant="outline" onClick={() => setClearOpen(true)}>
            {t("detail.clearFraudFlagAction")}
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => setExportOpen(true)}>
          {t("detail.exportAction")}
        </Button>
        {d.accountStatus !== "erased" ? (
          <Button variant="outline" onClick={() => setEraseOpen(true)}>
            {t("detail.eraseAction")}
          </Button>
        ) : null}
      </div>

      <TypedConfirmActionDialog
        open={blockOpen}
        title={t("detail.blockConfirmTitle")}
        description={t("detail.blockConfirmBody")}
        confirmPhrase={BLOCK_PHRASE}
        onCancel={() => setBlockOpen(false)}
        onConfirm={(reason) => {
          onBlock(reason);
          setBlockOpen(false);
        }}
      />
      <ConfirmActionDialog
        open={clearOpen}
        title={t("detail.clearFraudFlagConfirmTitle")}
        description={t("detail.clearFraudFlagConfirmBody")}
        onCancel={() => setClearOpen(false)}
        onConfirm={(reason) => {
          onClearFraudFlag(reason);
          setClearOpen(false);
        }}
      />
      <ConfirmActionDialog
        open={exportOpen}
        title={t("detail.exportConfirmTitle")}
        description={t("detail.exportConfirmBody")}
        onCancel={() => setExportOpen(false)}
        onConfirm={(reason) => {
          onExport(reason);
          setExportOpen(false);
        }}
      />
      <TypedConfirmActionDialog
        open={eraseOpen}
        title={t("detail.eraseConfirmTitle")}
        description={t("detail.eraseConfirmBody")}
        confirmPhrase={ERASE_PHRASE}
        onCancel={() => setEraseOpen(false)}
        onConfirm={(reason) => {
          onErase(reason);
          setEraseOpen(false);
        }}
      />
    </>
  );
}

export function CustomerDetailView({
  customerId,
  onClose,
}: {
  customerId: string;
  onClose: () => void;
}) {
  const t = useTranslations("adminCustomers");
  const [d, setD] = useState<CustomerDetail | null>(() => getMockCustomer(customerId));

  const block = (_reason: string) =>
    setD((prev) => (prev ? { ...prev, accountStatus: "suspended" } : prev));
  const clearFraudFlag = (_reason: string) =>
    setD((prev) => (prev ? { ...prev, fraudFlag: false } : prev));
  const triggerExport = (_reason: string) => {
    // UI-only: a real export is produced by the worker job (CLAUDE.md account/privacy centre).
  };
  const triggerErasure = (_reason: string) =>
    setD((prev) => (prev ? { ...prev, accountStatus: "deletion_requested" } : prev));

  if (!d) {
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
          <SheetTitle>{d.name}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <StatusChip
                machine="customer_account"
                status={d.accountStatus}
                label={t(`accountStatus.${d.accountStatus}`)}
              />
            }
          >
            <Card className="space-y-1 p-3 text-sm">
              <p>
                {t("detail.phoneLabel")}: {d.maskedPhone}
              </p>
              <p>
                {t("detail.locationLabel")}: {d.city}, {d.stateCode}
              </p>
              <p>{t("ordersCountLine", { count: d.orderCount })}</p>
              <p>{t("returnsDisputesCountLine", { count: d.returnDisputeCount })}</p>
              {d.fraudFlag ? (
                <p className="font-medium text-destructive">{t("fraudFlagged")}</p>
              ) : null}
            </Card>
          </Section>

          <Section heading={t("detail.headingOrders")}>
            {d.recentOrders.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.ordersEmpty")}</p>
            ) : (
              <ul className="space-y-1">
                {d.recentOrders.map((o) => (
                  <li key={o.orderNo} className="rounded-md border border-border p-2 text-sm">
                    <span className="font-medium">{o.orderNo}</span> — {o.statusLabel} ·{" "}
                    <span className="tabular-nums">{formatDateTime(o.placedAt, LOCALE)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section heading={t("detail.headingTickets")}>
            {d.recentTickets.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.ticketsEmpty")}</p>
            ) : (
              <ul className="space-y-1">
                {d.recentTickets.map((tk) => (
                  <li key={tk.ticketNo} className="rounded-md border border-border p-2 text-sm">
                    <span className="font-medium">{tk.ticketNo}</span> — {tk.subject} ·{" "}
                    {tk.statusLabel}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section heading={t("detail.headingConsent")}>
            <ul className="space-y-1">
              {d.consents.map((c) => (
                <li
                  key={c.purpose}
                  className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-sm"
                >
                  <span>{t(`detail.consentPurpose.${c.purpose}`)}</span>
                  <span className={c.granted ? "text-success" : "text-muted-foreground"}>
                    {c.granted ? t("detail.consentGranted") : t("detail.consentWithheld")}
                  </span>
                </li>
              ))}
            </ul>
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel
              d={d}
              onBlock={block}
              onClearFraudFlag={clearFraudFlag}
              onExport={triggerExport}
              onErase={triggerErasure}
            />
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
