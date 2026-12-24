import {
  Alert,
  Button,
  Card,
  Checkbox,
  Field,
  FileInput,
  FormMessage,
  Input,
  Select,
  focusFirstInvalid,
} from "@korza/ui";
import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import { useTranslations } from "use-intl";
import { encryptPan, type DetailsPatch } from "./api";
import { BankForm, PickupForm } from "./bank-pickup-forms";
import { clearDrafts, useDraft } from "./drafts";
import { mapActionError, type ActionErrorKey } from "./create-error";
import { StepMessage } from "./step-message";
import {
  useRecordConsent,
  useSubmitApplication,
  useUpdateApplication,
  useUploadDocument,
} from "./hooks";
import type { Application } from "./schema";

const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const DOC_TYPES = [
  "pan",
  "gst_certificate",
  "udyam",
  "enrolment",
  "fssai",
  "aadhaar_masked",
  "shop_licence",
  "photo_id",
  "other",
] as const;

/** djb2: stable for equal input. An idempotency key is the form id plus this, so a retry of the same input reuses the key. */
function hash(value: unknown): string {
  let h = 5381;
  for (const ch of JSON.stringify(value)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(16);
}

function DetailsForm({ app, onSaved }: { app: Application; onSaved?: () => void }) {
  const t = useTranslations("onboarding");
  const update = useUpdateApplication();
  const [formId] = useState(() => crypto.randomUUID());
  const [legalName, setLegalName] = useDraft(app.seller_id, "d.legal", app.legal_name ?? "");
  const [gstin, setGstin] = useDraft(app.seller_id, "d.gstin", app.gstin ?? "");
  const [enrolment, setEnrolment] = useDraft(app.seller_id, "d.enrol", app.enrolment_number ?? "");
  const [udyam, setUdyam] = useDraft(app.seller_id, "d.udyam", app.udyam_number ?? "");
  const [pan, setPan] = useDraft(app.seller_id, "d.pan", "");
  const [error, setError] = useState<ActionErrorKey | null>(null);
  const [fieldError, setFieldError] = useState<{ gstin?: string; pan?: string }>({});
  const formRef = useRef<HTMLFormElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const panValue = pan.trim().toUpperCase();
    const gstinValue = gstin.trim().toUpperCase();
    const errors: { gstin?: string; pan?: string } = {};
    if (panValue && !PAN.test(panValue)) errors.pan = t("actions.errors.panInvalid");
    if (gstinValue && !GSTIN.test(gstinValue)) errors.gstin = t("actions.errors.gstinInvalid");
    setFieldError(errors);
    if (errors.pan || errors.gstin) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const patch: DetailsPatch = {};
    const same = (a: string, b: string | null) => a.trim() === (b ?? "");
    if (!same(legalName, app.legal_name)) patch.legal_name = legalName.trim() || null;
    if (app.tax_segment === "A" && !same(gstinValue, app.gstin)) patch.gstin = gstinValue || null;
    if (app.tax_segment === "C" && !same(enrolment, app.enrolment_number))
      patch.enrolment_number = enrolment.trim() || null;
    if (!same(udyam, app.udyam_number)) patch.udyam_number = udyam.trim() || null;
    try {
      if (panValue) patch.pan = await encryptPan(app.seller_id, panValue);
      if (Object.keys(patch).length === 0) {
        // nothing changed: "Save and continue" just moves on
        onSaved?.();
        return;
      }
      await update.mutateAsync({
        sellerId: app.seller_id,
        expectedVersion: app.version,
        patch,
        idempotencyKey: `${formId}-${app.version}-${hash(patch)}`,
      });
      clearDrafts(app.seller_id, ["d.legal", "d.gstin", "d.enrol", "d.udyam", "d.pan"]);
      setPan("");
      onSaved?.();
    } catch (err) {
      setError(mapActionError(err));
    }
  };

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("actions.detailsTitle")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("actions.detailsHint")}</p>
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label={t("actions.legalName")}>
          {(control) => (
            <Input
              size="lg"
              {...control}
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
            />
          )}
        </Field>
        {app.tax_segment === "A" ? (
          <Field label={t("actions.gstin")} error={fieldError.gstin}>
            {(control) => (
              <Input
                size="lg"
                autoCapitalize="characters"
                {...control}
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        {app.tax_segment === "C" ? (
          <Field label={t("actions.enrolment")}>
            {(control) => (
              <Input
                size="lg"
                {...control}
                value={enrolment}
                onChange={(e) => setEnrolment(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field label={t("actions.udyam")}>
          {(control) => (
            <Input
              size="lg"
              {...control}
              value={udyam}
              onChange={(e) => setUdyam(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={`${t("actions.pan")}${app.pan_last4 ? ` (${t("status.details.masked", { last4: app.pan_last4 })})` : ""}`}
          hint={t("actions.panHint")}
          error={fieldError.pan}
        >
          {(control) => (
            <Input
              size="lg"
              autoCapitalize="characters"
              autoComplete="off"
              {...control}
              value={pan}
              onChange={(e) => setPan(e.target.value)}
            />
          )}
        </Field>
        <StepMessage error={error} checkFields={Boolean(fieldError.gstin || fieldError.pan)} />
        <Button type="submit" size="lg" className="w-full" disabled={update.isPending}>
          {update.isPending ? t("actions.saving") : t("actions.saveAndContinue")}
        </Button>
      </form>
    </Card>
  );
}

function UploadForm({ app }: { app: Application }) {
  const t = useTranslations("onboarding");
  const upload = useUploadDocument();
  const [formId] = useState(() => crypto.randomUUID());
  const [docType, setDocType] = useState<string>(app.required_documents[0] ?? "pan");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<ActionErrorKey | "uploadUnknown" | null>(null);
  const [fileMissing, setFileMissing] = useState(false);
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (!file) {
      setFileMissing(true);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      await upload.mutateAsync({
        sellerId: app.seller_id,
        docType,
        file,
        idempotencyKey: `${formId}-${app.documents.length}-${docType}`,
      });
      setFile(null);
      setDone(true);
    } catch (err) {
      const key = mapActionError(err);
      setError(key === "unknown" ? "uploadUnknown" : key);
    }
  };

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("actions.documentsTitle")}</h2>
      {app.required_documents.length > 0 ? (
        <p className="mb-3 text-sm text-muted-foreground">
          {t("actions.required", {
            types: app.required_documents
              .map((d) =>
                t.has(`status.documents.types.${d}` as never)
                  ? t(`status.documents.types.${d}` as never)
                  : d,
              )
              .join(", "),
          })}
        </p>
      ) : null}
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label={t("actions.docType")} required>
          {(control) => (
            <Select
              size="lg"
              {...control}
              value={docType}
              onChange={(e) => setDocType(e.target.value)}
            >
              {DOC_TYPES.map((d) => (
                <option key={d} value={d}>
                  {t(`status.documents.types.${d}` as never)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label={t("actions.file")}
          hint={t("actions.fileHint")}
          required
          error={fileMissing && !file ? t("actions.errors.fileMissing") : undefined}
        >
          {(control) => (
            <FileInput
              {...control}
              size="lg"
              buttonLabel={t("actions.chooseFile")}
              noFileLabel={t("actions.noFile")}
              fileName={file ? file.name : ""}
              accept="application/pdf,image/jpeg,image/png,image/webp"
              onFilesChange={(files) => setFile(files[0] ?? null)}
            />
          )}
        </Field>
        <FormMessage tone={error ? "error" : "success"}>
          {error ? t(`actions.errors.${error}` as never) : done ? t("actions.uploaded") : null}
        </FormMessage>
        <Button
          type="submit"
          size="lg"
          variant={file ? "default" : "outline"}
          className="w-full"
          disabled={upload.isPending}
        >
          {upload.isPending ? t("actions.uploading") : t("actions.upload")}
        </Button>
      </form>
    </Card>
  );
}

const DETAIL_GAPS = ["legal_name", "pan", "gstin", "enrolment_number", "udyam_number"];
const STEP_KEYS = ["details", "bank", "pickup", "documents", "submit"] as const;
type StepKey = (typeof STEP_KEYS)[number];

/** The step that fills a missing item from the server's list, or null when it is filled on the submit step itself. */
export function gapStep(gap: string): StepKey | null {
  if (DETAIL_GAPS.includes(gap)) return "details";
  if (gap.startsWith("document:")) return "documents";
  return null;
}

function missingLabel(key: string, t: ReturnType<typeof useTranslations>): string {
  if (key.startsWith("document:")) {
    const type = key.slice("document:".length);
    return t("actions.missing.document", {
      type: t.has(`status.documents.types.${type}` as never)
        ? t(`status.documents.types.${type}` as never)
        : type,
    });
  }
  return t.has(`actions.missing.${key}` as never) ? t(`actions.missing.${key}` as never) : key;
}

function SubmitPanel({
  app,
  optional,
  onGoTo,
}: {
  app: Application;
  optional: { bank: boolean; pickup: boolean };
  /** Opens the step where a missing item is filled in. */
  onGoTo: (step: StepKey) => void;
}) {
  const t = useTranslations("onboarding");
  const consent = useRecordConsent();
  const submit = useSubmitApplication();
  const [formId] = useState(() => crypto.randomUUID());
  const [ticked, setTicked] = useState(app.consent.recorded);
  const [error, setError] = useState<ActionErrorKey | null>(null);
  const gaps = app.missing.filter((m) => m !== "consent");
  const busy = consent.isPending || submit.isPending;

  const onSubmit = async () => {
    setError(null);
    try {
      let current = app;
      if (!app.consent.recorded) {
        current = await consent.mutateAsync({
          sellerId: app.seller_id,
          idempotencyKey: `${formId}-consent`,
        });
      }
      await submit.mutateAsync({
        sellerId: current.seller_id,
        expectedVersion: current.version,
        idempotencyKey: `${formId}-submit-${current.version}`,
      });
    } catch (err) {
      setError(mapActionError(err));
    }
  };

  return (
    <Card className="p-4">
      <h2 className="mb-2 text-base font-semibold">{t("actions.submitTitle")}</h2>
      <div className="space-y-4">
        {gaps.length > 0 ? (
          <div role="status" aria-label={t("actions.missingTitle")}>
            <p className="text-sm font-medium">{t("actions.missingTitle")}</p>
            {/* Each gap opens the step that fills it, so the seller does not have to work out where it belongs. */}
            <ul className="space-y-1 text-sm">
              {gaps.map((g) => {
                const target = gapStep(g);
                return (
                  <li key={g}>
                    {target ? (
                      <button
                        type="button"
                        onClick={() => onGoTo(target)}
                        className="inline-flex min-h-11 items-center gap-1 text-left font-medium text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >
                        {t("actions.missingGoTo", {
                          item: missingLabel(g, t),
                          step: t(`actions.steps.${target}` as never),
                        })}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">{missingLabel(g, t)}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {optional.bank || optional.pickup ? (
          <Alert variant="info">
            {optional.bank && optional.pickup
              ? t("actions.optionalBoth")
              : optional.bank
                ? t("actions.optionalBank")
                : t("actions.optionalPickup")}
          </Alert>
        ) : null}
        <Checkbox
          label={<span className="text-sm">{t("actions.consent")}</span>}
          checked={ticked}
          disabled={app.consent.recorded}
          onChange={(e) => setTicked(e.target.checked)}
        />
        <StepMessage error={error} />
        <Button
          size="lg"
          className="w-full"
          disabled={busy || !ticked || gaps.length > 0}
          onClick={() => void onSubmit()}
        >
          {busy ? t("actions.submitting") : t("actions.submit")}
        </Button>
      </div>
    </Card>
  );
}

/** Which steps are complete, from what the server returned (so a refresh, or a second device, resumes correctly). */
function stepDone(app: Application): Record<StepKey, boolean> {
  return {
    details: !app.missing.some((m) => DETAIL_GAPS.includes(m)),
    bank: app.bank !== null,
    pickup: app.warehouse !== null,
    documents:
      !app.missing.some((m) => m.startsWith("document:")) &&
      (app.documents.length > 0 || app.required_documents.length === 0),
    submit: false,
  };
}

function StepIndicator({
  done,
  current,
  onGo,
  progressRef,
}: {
  done: Record<StepKey, boolean>;
  current: number;
  onGo: (i: number) => void;
  progressRef: Ref<HTMLParagraphElement>;
}) {
  const t = useTranslations("onboarding");
  return (
    <nav aria-label={t("actions.steps.label")}>
      <p
        ref={progressRef}
        tabIndex={-1}
        className="mb-2 text-sm text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {t("actions.steps.progress", { n: current + 1, total: STEP_KEYS.length })}
      </p>
      <ol className="grid grid-cols-5 gap-1">
        {STEP_KEYS.map((key, i) => (
          <li key={key}>
            <button
              type="button"
              onClick={() => onGo(i)}
              aria-current={i === current ? "step" : undefined}
              className={`flex min-h-12 w-full flex-col items-center justify-center rounded-md border px-1 py-1 text-center text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                i === current ? "border-primary bg-primary/10 font-medium" : "border-border"
              }`}
            >
              <span aria-hidden="true">{done[key] ? "✓" : i + 1}</span>
              <span>{t(`actions.steps.${key}` as never)}</span>
              {done[key] ? <span className="sr-only">{t("status.steps.done")}</span> : null}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * Shown while the application is editable (status applied or kyc_info_needed): a five-step flow (business details, bank account, pickup address,
 * documents, consent and submit). Every step saves on its own through the existing RPCs, so progress survives a refresh; the first step that is not
 * done is where a returning seller lands. Bank and pickup address are not required to submit (client decision, migration 0053); the server lists what is.
 */
export function ApplicationActions({ app }: { app: Application }) {
  const t = useTranslations("onboarding");
  const done = stepDone(app);
  const [step, setStep] = useState(() => {
    const first = STEP_KEYS.findIndex((k) => !done[k]);
    return first === -1 ? STEP_KEYS.length - 1 : first;
  });
  const go = (i: number) => setStep(Math.max(0, Math.min(STEP_KEYS.length - 1, i)));
  const key = STEP_KEYS[step]!;
  // On a step change (not the first render), bring the step list back into view and move focus to the
  // "Step n of 5" line, so the new step is read out and is not left half under the sticky header with the
  // page still scrolled to where the previous step's Continue button was. scrollIntoView honours the
  // html scroll-padding-top that clears the header (index.css).
  const progressRef = useRef<HTMLParagraphElement>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    const el = progressRef.current;
    if (!el) return;
    el.scrollIntoView?.({ block: "start" });
    // A step button in the list keeps focus (the list is already in view); Continue, Back and a save move it here.
    if (!el.parentElement?.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [step]);
  return (
    <div className="space-y-4">
      <StepIndicator done={done} current={step} onGo={go} progressRef={progressRef} />
      {key === "details" ? <DetailsForm app={app} onSaved={() => go(step + 1)} /> : null}
      {key === "bank" ? <BankForm app={app} onSaved={() => go(step + 1)} /> : null}
      {key === "pickup" ? <PickupForm app={app} onSaved={() => go(step + 1)} /> : null}
      {key === "documents" ? <UploadForm app={app} /> : null}
      {key === "submit" ? (
        <SubmitPanel
          // Keyed by the seller only: recording consent changes the version and the missing list, and a key that
          // followed them would rebuild the panel and lose the error of a refused submit (the error lives here).
          key={app.seller_id}
          app={app}
          optional={{ bank: !done.bank, pickup: !done.pickup }}
          onGoTo={(target) => go(STEP_KEYS.indexOf(target))}
        />
      ) : null}
      {/* One filled button per step (the step's own "Save and continue" or "Upload document"); moving without
          saving is a quiet, explicit choice. Typed values stay in the in-memory draft when the seller moves. */}
      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="flex-1"
          disabled={step === 0}
          onClick={() => go(step - 1)}
        >
          {t("actions.steps.back")}
        </Button>
        {step < STEP_KEYS.length - 1 ? (
          <Button
            type="button"
            variant={key === "documents" ? "outline" : "ghost"}
            size="lg"
            className="flex-1"
            onClick={() => go(step + 1)}
          >
            {key === "documents" ? t("actions.steps.nextStep") : t("actions.steps.next")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
