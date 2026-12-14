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
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  getMockCategoryWave,
  type CategoryWave,
  type CategoryWaveRow,
  type LicenceChecklistEntry,
  type WaveHistoryEntry,
} from "./mock";

const LOCALE = "en" as const;

const LICENCE_OPTIONS = ["fssai", "bis", "legal_metrology", "cosmetics_licence"] as const;
const CLAIM_OPTIONS = ["gi_tag", "handloom", "handmade", "medical_claim", "other"] as const;

const WAVE_LABEL_KEY: Record<CategoryWave, string> = {
  1: "wave.launch",
  2: "wave.wave1",
  3: "wave.wave2",
};

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../sellers/seller-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminCatalogWaves");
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

function HistoryList({ history }: { history: WaveHistoryEntry[] }) {
  const t = useTranslations("adminCatalogWaves");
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

function LicenceChecklist({ checklist }: { checklist: LicenceChecklistEntry[] }) {
  const t = useTranslations("adminCatalogWaves");
  if (checklist.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("detail.checklistEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {checklist.map((entry) => (
        <li key={entry.id}>
          <Card className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span>
              {entry.sellerName} · {t(`licence.${entry.licence}`)}
            </span>
            <StatusChip
              machine="licence_checklist"
              status={entry.status}
              label={t(`detail.checklistStatus.${entry.status}`)}
            />
          </Card>
        </li>
      ))}
    </ul>
  );
}

type EditFormState = { requiredLicences: string[]; blockedClaims: string[] };

function EditLicencesClaimsDialog({
  open,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  initial: EditFormState;
  onClose: () => void;
  onSave: (form: EditFormState, reason: string) => void;
}) {
  const t = useTranslations("adminCatalogWaves");
  const [form, setForm] = useState<EditFormState>(initial);
  const [step, setStep] = useState<"form" | "confirm">("form");

  const close = () => {
    onClose();
    setForm(initial);
    setStep("form");
  };

  return (
    <>
      <Dialog open={open && step === "form"} onOpenChange={(next) => !next && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.editDialogTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setStep("confirm");
            }}
          >
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("detail.requiredLicencesLabel")}</legend>
              {LICENCE_OPTIONS.map((licence) => (
                <label key={licence} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.requiredLicences.includes(licence)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        requiredLicences: e.target.checked
                          ? [...form.requiredLicences, licence]
                          : form.requiredLicences.filter((l) => l !== licence),
                      })
                    }
                  />
                  {t(`licence.${licence}`)}
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("detail.blockedClaimsLabel")}</legend>
              {CLAIM_OPTIONS.map((claim) => (
                <label key={claim} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.blockedClaims.includes(claim)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        blockedClaims: e.target.checked
                          ? [...form.blockedClaims, claim]
                          : form.blockedClaims.filter((c) => c !== claim),
                      })
                    }
                  />
                  {t(`claim.${claim}`)}
                </label>
              ))}
            </fieldset>
            <DialogFooter>
              <Button type="submit">{t("detail.continue")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog
        open={open && step === "confirm"}
        title={t("detail.editConfirmTitle")}
        description={t("detail.editConfirmBody")}
        onCancel={() => setStep("form")}
        onConfirm={(reason) => {
          onSave(form, reason);
          close();
        }}
      />
    </>
  );
}

function ActionsPanel({
  row,
  onToggleGate,
  onEditLicencesClaims,
}: {
  row: CategoryWaveRow;
  onToggleGate: (reason: string) => void;
  onEditLicencesClaims: (form: EditFormState, reason: string) => void;
}) {
  const t = useTranslations("adminCatalogWaves");
  const [toggleOpen, setToggleOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setToggleOpen(true)}>
          {row.status === "active" ? t("detail.gateCategory") : t("detail.enableCategory")}
        </Button>
        <Button variant="outline" onClick={() => setEditOpen(true)}>
          {t("detail.editLicencesClaims")}
        </Button>
      </div>

      <ConfirmActionDialog
        open={toggleOpen}
        title={
          row.status === "active" ? t("detail.gateCategoryTitle") : t("detail.enableCategoryTitle")
        }
        description={
          row.status === "active" ? t("detail.gateCategoryBody") : t("detail.enableCategoryBody")
        }
        onCancel={() => setToggleOpen(false)}
        onConfirm={(reason) => {
          onToggleGate(reason);
          setToggleOpen(false);
        }}
      />

      <EditLicencesClaimsDialog
        open={editOpen}
        initial={{ requiredLicences: row.requiredLicences, blockedClaims: row.blockedClaims }}
        onClose={() => setEditOpen(false)}
        onSave={onEditLicencesClaims}
      />
    </>
  );
}

export function CategoryWaveDetailView({
  categoryId,
  onClose,
}: {
  categoryId: string;
  onClose: () => void;
}) {
  const t = useTranslations("adminCatalogWaves");
  const [row, setRow] = useState<CategoryWaveRow | null>(() => getMockCategoryWave(categoryId));

  const addHistory = (entry: Omit<WaveHistoryEntry, "id">) => ({
    id: crypto.randomUUID(),
    ...entry,
  });

  const toggleGate = (reason: string) => {
    setRow((prev) => {
      if (!prev) return prev;
      const nextStatus = prev.status === "active" ? "gated" : "active";
      return {
        ...prev,
        status: nextStatus,
        history: [
          addHistory({
            kind: nextStatus === "gated" ? "gated" : "enabled",
            note: reason,
            by: "You (Admin)",
            at: new Date().toISOString(),
          }),
          ...prev.history,
        ],
      };
    });
  };

  const editLicencesClaims = (form: EditFormState, reason: string) => {
    setRow((prev) => {
      if (!prev) return prev;
      const licencesChanged = form.requiredLicences.join(",") !== prev.requiredLicences.join(",");
      return {
        ...prev,
        requiredLicences: form.requiredLicences,
        blockedClaims: form.blockedClaims,
        history: [
          addHistory({
            kind: licencesChanged ? "licences_updated" : "claims_updated",
            note: reason,
            by: "You (Admin)",
            at: new Date().toISOString(),
          }),
          ...prev.history,
        ],
      };
    });
  };

  if (!row) {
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
          <SheetTitle>{row.name}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip
                  machine="category_gate"
                  status={row.status}
                  label={t(`status.${row.status}`)}
                />
                <span>{t(WAVE_LABEL_KEY[row.wave])}</span>
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">
              {row.allIndiaReady ? t("allIndiaReady") : t("detail.notAllIndiaReady")}
            </p>
          </Section>

          <Section heading={t("detail.headingLicencesClaims")}>
            <Card className="space-y-2 p-3 text-sm">
              <p>
                {t("detail.requiredLicencesLabel")}:{" "}
                {row.requiredLicences.length === 0
                  ? t("detail.none")
                  : row.requiredLicences.map((l) => t(`licence.${l}`)).join(", ")}
              </p>
              <p>
                {t("detail.blockedClaimsLabel")}:{" "}
                {row.blockedClaims.length === 0
                  ? t("detail.none")
                  : row.blockedClaims.map((c) => t(`claim.${c}`)).join(", ")}
              </p>
            </Card>
          </Section>

          <Section heading={t("detail.headingChecklist")}>
            <LicenceChecklist checklist={row.licenceChecklist} />
          </Section>

          <Section heading={t("detail.headingActions")}>
            <ActionsPanel
              row={row}
              onToggleGate={toggleGate}
              onEditLicencesClaims={editLicencesClaims}
            />
          </Section>

          <Section heading={t("detail.headingHistory")}>
            <HistoryList history={row.history} />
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
