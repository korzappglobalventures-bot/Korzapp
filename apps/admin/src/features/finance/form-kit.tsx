import {
  Alert,
  Button,
  ConfirmDialog,
  Field,
  FileInput,
  Input,
  MoneyInput,
  Select,
  Textarea,
  focusFirstInvalid,
  formatDate,
  formatDateTime,
  formatMoney,
  humaniseCode,
} from "@korza/ui";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import * as api from "./api";
import { mapFinanceError, type FinanceErrorKey } from "./errors";
import { todayIso } from "./money";

// Shared pieces of the finance desk: the one inline form, the one reason dialog for stop/reject/fail acts, and the
// formatting helpers (money, dates, method and role words, one masking pattern for accounts). Wave 1 T2, T3, T4.

const LATIN_METHODS = new Set(["neft", "imps", "rtgs", "upi"]);

/** Money, dates and code labels in the page locale. Never prints a raw code or an ISO date. */
export function useFinanceFormat() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  const t = useTranslations("adminFinance");
  const label = (prefix: string, code: string) =>
    t.has(`${prefix}.${code}` as never) ? t(`${prefix}.${code}` as never) : humaniseCode(code);
  return {
    locale,
    money: (paise: number) => formatMoney(paise, locale),
    /** A date and time, e.g. "12 Dec 2026, 3:30 pm". */
    when: (iso: string) => formatDateTime(iso, locale),
    /** A day without a time ("12 Dec 2026"); "-" when the value is not a date. */
    day: (value: string) => formatDate(value, locale) || "-",
    /** NEFT, UPI, Cash; an unknown method in plain words. Bank abbreviations stay Latin (docs/HINDI-GLOSSARY.md). */
    method: (code: string) =>
      LATIN_METHODS.has(code) ? code.toUpperCase() : label("methods", code),
    /** Finance maker, Seller; an unknown role in plain words. */
    role: (code: string | null) => (code ? label("roles", code) : t("roles.unknown")),
    /** The one way an account number is shown: "account ending 4321". */
    account: (last4: string) => t("accountEnding", { last4 }),
  };
}

export type FieldDef = {
  name: string;
  label: string;
  kind?: "text" | "textarea" | "money" | "date" | "select" | "file";
  options?: { value: string; label: string }[];
  optional?: boolean;
  initial?: string;
  hint?: string;
  /** What to say when the field is empty; defaults by kind. */
  missing?: string;
  /** Fewest characters for a text field (a reason is 3). */
  minLength?: number;
  maxLength?: number;
  accept?: string;
};

/** Paise of a money field's value ("" when empty). */
export const paiseOf = (v: string | undefined): number => Number(v ?? "0");

/**
 * The one inline form of the finance desk (wave 1 T3): shared Field controls with a required mark, an error under
 * each field that says what to do, focus on the first invalid field, and the footer of a dialog (Cancel, then the
 * act on the right). Money fields hold paise as a string. `destructive` paints the act red; `title` names what the
 * form does and to whom ("Record deposit received for Asha Crafts").
 */
export function MiniForm({
  title,
  fields,
  submit,
  destructive = false,
  onSubmit,
  onCancel,
}: {
  title?: string;
  fields: FieldDef[];
  submit: string;
  destructive?: boolean;
  onSubmit: (values: Record<string, string>, files: Record<string, File | null>) => Promise<void>;
  onCancel?: () => void;
}) {
  const t = useTranslations("adminFinance");
  const formRef = useRef<HTMLFormElement>(null);
  const [files, setFiles] = useState<Record<string, File | null>>({});
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      fields.map((f) => [
        f.name,
        f.initial ?? (f.kind === "date" ? todayIso() : (f.options?.[0]?.value ?? "")),
      ]),
    ),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  const [busy, setBusy] = useState(false);

  const problem = (f: FieldDef): string | null => {
    if (f.kind === "file") {
      const file = files[f.name];
      if (!file) return f.optional ? null : (f.missing ?? t("form.required"));
      if (!api.proofExtension(file.type)) return t("errors.fileType");
      if (file.size > api.PROOF_MAX_BYTES) return t("errors.fileSize");
      return null;
    }
    const v = (values[f.name] ?? "").trim();
    if (v === "") {
      if (f.optional) return null;
      if (f.missing) return f.missing;
      if (f.kind === "money") return t("form.enterAmount");
      if (f.kind === "date") return t("form.pickDate");
      return t("form.required");
    }
    if (f.kind === "money") return Number(v) >= 1 ? null : t("form.enterAmount");
    if (f.kind === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return t("form.pickDate");
      return v > todayIso() ? t("form.futureDate") : null;
    }
    if (f.minLength && v.length < f.minLength) return t("form.tooShort", { min: f.minLength });
    return null;
  };

  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const found: Record<string, string> = {};
    for (const f of fields) {
      const p = problem(f);
      if (p) found[f.name] = p;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setBusy(true);
    try {
      await onSubmit(values, files);
    } catch (err) {
      setError(mapFinanceError(err));
    } finally {
      setBusy(false);
    }
  };
  const set = (name: string, value: string) => setValues((v) => ({ ...v, [name]: value }));

  return (
    <form
      ref={formRef}
      onSubmit={(e) => void go(e)}
      noValidate
      aria-label={title}
      className="space-y-4 rounded-md border border-border p-4"
    >
      {title ? <p className="font-semibold">{title}</p> : null}
      {fields.map((f) => (
        <Field
          key={f.name}
          label={f.label}
          hint={f.hint}
          error={errors[f.name]}
          required={!f.optional}
          optionalLabel={t("form.optional")}
        >
          {(c) =>
            f.kind === "file" ? (
              <FileInput
                {...c}
                buttonLabel={t("form.chooseFile")}
                noFileLabel={t("form.noFile")}
                accept={f.accept}
                onFilesChange={(list) => setFiles((x) => ({ ...x, [f.name]: list[0] ?? null }))}
              />
            ) : f.kind === "select" ? (
              <Select {...c} value={values[f.name]} onChange={(e) => set(f.name, e.target.value)}>
                {(f.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            ) : f.kind === "money" ? (
              <MoneyInput
                {...c}
                valuePaise={values[f.name] ? Number(values[f.name]) : null}
                onValuePaiseChange={(p) => set(f.name, p === null ? "" : String(p))}
              />
            ) : f.kind === "date" ? (
              <Input
                {...c}
                type="date"
                max={todayIso()}
                value={values[f.name]}
                onChange={(e) => set(f.name, e.target.value)}
              />
            ) : f.kind === "textarea" ? (
              <Textarea
                {...c}
                rows={2}
                maxLength={f.maxLength ?? 500}
                value={values[f.name]}
                onChange={(e) => set(f.name, e.target.value)}
              />
            ) : (
              <Input
                {...c}
                maxLength={f.maxLength ?? 200}
                value={values[f.name]}
                onChange={(e) => set(f.name, e.target.value)}
              />
            )
          }
        </Field>
      ))}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <FormFooter>
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
            {t("cancel")}
          </Button>
        ) : null}
        <Button type="submit" variant={destructive ? "destructive" : "default"} loading={busy}>
          {submit}
        </Button>
      </FormFooter>
    </form>
  );
}

/** The footer of every inline finance form, like a dialog's: Cancel first, the act last and on the right. */
export function FormFooter({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2">{children}</div>;
}

/**
 * A stop, reject or fail act that needs a reason (wave 1 T2): an outline trigger in the row, a confirmation that names
 * the act, a reason box with its own error, the act in red. The dialog stays open and shows the server's refusal in
 * words when the act fails.
 */
export function ReasonDialog({
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel,
  reasonLabel,
  destructive = true,
  disabled,
  onConfirm,
}: {
  trigger: string;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  reasonLabel?: string;
  destructive?: boolean;
  disabled?: boolean;
  onConfirm: (reason: string) => Promise<unknown>;
}) {
  const t = useTranslations("adminFinance");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setReason("");
          setReasonError(null);
          setError(null);
        }
      }}
      trigger={
        <Button type="button" variant="outline" disabled={disabled}>
          {trigger}
        </Button>
      }
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel ?? t("cancel")}
      tone={destructive ? "destructive" : "default"}
      error={error ? t(`errors.${error}` as never) : null}
      onConfirm={async () => {
        setError(null);
        const text = reason.trim();
        if (text.length < 3) {
          setReasonError(t("form.enterReason"));
          throw new Error("reason_required");
        }
        setReasonError(null);
        try {
          await onConfirm(text);
        } catch (e) {
          setError(mapFinanceError(e));
          throw e;
        }
      }}
    >
      <Field label={reasonLabel ?? t("form.reasonLabel")} error={reasonError} required>
        {(c) => (
          <Textarea
            {...c}
            // The dialog exists to take this reason: focus starts here, not on Cancel (DESIGN 3.7).
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

/** A money act that needs no reason but must be confirmed (approve a deduction, net balances, book a refund). */
export function ConfirmAct({
  trigger,
  title,
  description,
  confirmLabel,
  destructive = false,
  disabled,
  onConfirm,
}: {
  trigger: string;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  disabled?: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const t = useTranslations("adminFinance");
  const [error, setError] = useState<FinanceErrorKey | null>(null);
  return (
    <ConfirmDialog
      onOpenChange={(o) => (o ? setError(null) : undefined)}
      trigger={
        <Button type="button" variant="outline" disabled={disabled}>
          {trigger}
        </Button>
      }
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={t("cancel")}
      tone={destructive ? "destructive" : "default"}
      error={error ? t(`errors.${error}` as never) : null}
      onConfirm={async () => {
        setError(null);
        try {
          await onConfirm();
        } catch (e) {
          setError(mapFinanceError(e));
          throw e;
        }
      }}
    />
  );
}
