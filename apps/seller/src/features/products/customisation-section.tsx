import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Field,
  FormMessage,
  Input,
  Select,
  focusFirstInvalid,
} from "@korza/ui";
import { useSellerToast } from "../shell/seller-page";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  buildFieldPayload,
  CUSTOMISATION_LIMITS,
  makeFieldCode,
  type FieldDraft,
  type FieldDraftError,
} from "./customisation";
import type { CustomisationField, ProductDetail } from "./detail-schema";
import { useFocusFirstField, useReturnFocus } from "./form-focus";
import { hashOf, mapProductError, paiseToRupees, type ProductErrorKey } from "./errors";
import { useDeleteCustomisationField, useSaveCustomisationField } from "./hooks";

const emptyDraft = (): FieldDraft => ({
  label: "",
  type: "text",
  required: false,
  maxLen: "30",
  price: "",
  options: [
    { label: "", price: "" },
    { label: "", price: "" },
  ],
});

const toDraft = (f: CustomisationField): FieldDraft => ({
  label: f.label,
  type: f.type,
  required: f.required,
  maxLen: f.max_len ? String(f.max_len) : "30",
  price: f.price_delta_paise ? paiseToRupees(f.price_delta_paise) : "",
  options: (f.options ?? []).map((o) => ({
    label: o.label,
    price: o.price_delta_paise ? paiseToRupees(o.price_delta_paise) : "",
  })),
});

/** Add a field (field = undefined) or edit one. The type and the key of a field are fixed once it exists. */
function FieldForm({
  product,
  field,
  onDone,
}: {
  product: ProductDetail;
  field?: CustomisationField;
  onDone: () => void;
}) {
  const t = useTranslations("products");
  const save = useSaveCustomisationField();
  const [formId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<FieldDraft>(() => (field ? toDraft(field) : emptyDraft()));
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [bad, setBad] = useState<FieldDraftError | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { toast } = useSellerToast();
  useFocusFirstField(formRef);
  const patch = (p: Partial<FieldDraft>) => setDraft((d) => ({ ...d, ...p }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const code =
      field?.code ??
      makeFieldCode(
        draft.label,
        product.customisation_fields.map((f) => f.code),
      );
    const built = buildFieldPayload(draft, code);
    setBad(built.ok ? null : built.error);
    if (!built.ok) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      await save.mutateAsync({
        productId: product.product_id,
        field: built.payload,
        idempotencyKey: `${formId}-${hashOf(built.payload)}`,
      });
      toast({ message: t("customisation.saved"), tone: "success" });
      onDone();
    } catch (err) {
      setError(mapProductError(err));
    }
  };
  // The message for one field, shown under that field (wave 1 T3); option errors go on every option row's field.
  const fieldError = (kind: FieldDraftError) =>
    bad === kind ? t(`customisation.bad.${kind}` as never) : undefined;

  const setOption = (i: number, p: Partial<FieldDraft["options"][number]>) =>
    patch({ options: draft.options.map((o, j) => (j === i ? { ...o, ...p } : o)) });

  return (
    <form
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      noValidate
      aria-label={t("customisation.formLabel")}
      className="space-y-3 rounded-md border border-border p-3"
    >
      <Field
        label={t("customisation.label")}
        required
        hint={t("customisation.labelHint")}
        error={fieldError("label")}
      >
        {(control) => (
          <Input
            size="lg"
            {...control}
            value={draft.label}
            maxLength={80}
            onChange={(e) => patch({ label: e.target.value })}
          />
        )}
      </Field>
      {!field ? (
        <Field label={t("customisation.type")} required>
          {(control) => (
            <Select
              size="lg"
              {...control}
              value={draft.type}
              onChange={(e) => patch({ type: e.target.value === "choice" ? "choice" : "text" })}
            >
              <option value="text">{t("customisation.types.text")}</option>
              <option value="choice">{t("customisation.types.choice")}</option>
            </Select>
          )}
        </Field>
      ) : null}
      <Checkbox
        label={t("customisation.required")}
        checked={draft.required}
        onChange={(e) => patch({ required: e.target.checked })}
      />
      {draft.type === "text" ? (
        <>
          <Field
            label={t("customisation.maxLen", { max: CUSTOMISATION_LIMITS.maxLen })}
            required
            error={fieldError("maxLen")}
          >
            {(control) => (
              <Input
                size="lg"
                className="w-32"
                inputMode="numeric"
                {...control}
                value={draft.maxLen}
                onChange={(e) => patch({ maxLen: e.target.value })}
              />
            )}
          </Field>
          <Field
            label={t("customisation.textPrice")}
            hint={t("customisation.priceHint")}
            error={fieldError("price")}
          >
            {(control) => (
              <Input
                size="lg"
                className="w-40"
                inputMode="decimal"
                {...control}
                value={draft.price}
                onChange={(e) => patch({ price: e.target.value })}
              />
            )}
          </Field>
        </>
      ) : (
        <fieldset className="space-y-2" aria-invalid={bad === "optionsCount" ? true : undefined}>
          <legend className="text-sm font-medium">{t("customisation.options")}</legend>
          <p className="text-sm text-muted-foreground">{t("customisation.optionsHint")}</p>
          {draft.options.map((o, i) => (
            <div key={i} className="space-y-2 rounded-md border border-border p-2">
              <Field
                label={t("customisation.optionLabel", { n: i + 1 })}
                error={
                  (bad === "optionLabel" && (o.label.trim() === "" || o.label.length > 60)) ||
                  bad === "optionDuplicate"
                    ? t(`customisation.bad.${bad}` as never)
                    : undefined
                }
              >
                {(control) => (
                  <Input
                    size="lg"
                    {...control}
                    value={o.label}
                    maxLength={60}
                    onChange={(e) => setOption(i, { label: e.target.value })}
                  />
                )}
              </Field>
              <div className="flex items-end gap-2">
                <Field
                  className="flex-1"
                  label={t("customisation.optionPrice", { n: i + 1 })}
                  error={bad === "optionPrice" ? fieldError("optionPrice") : undefined}
                >
                  {(control) => (
                    <Input
                      size="lg"
                      inputMode="decimal"
                      {...control}
                      value={o.price}
                      onChange={(e) => setOption(i, { price: e.target.value })}
                    />
                  )}
                </Field>
                {/* Removing a choice from an unsaved form changes nothing yet: no confirmation needed. */}
                <Button
                  type="button"
                  variant="outline"
                  aria-label={t("customisation.removeOption", { n: i + 1 })}
                  onClick={() => patch({ options: draft.options.filter((_, j) => j !== i) })}
                >
                  {t("customisation.remove")}
                </Button>
              </div>
            </div>
          ))}
          {bad === "optionsCount" ? (
            <FormMessage tone="error">{t("customisation.bad.optionsCount")}</FormMessage>
          ) : null}
          {draft.options.length < CUSTOMISATION_LIMITS.maxOptions ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => patch({ options: [...draft.options, { label: "", price: "" }] })}
            >
              {t("customisation.addOption")}
            </Button>
          ) : null}
        </fieldset>
      )}
      <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" variant="outline" disabled={save.isPending}>
          {save.isPending ? t("customisation.saving") : t("customisation.save")}
        </Button>
        <Button type="button" size="lg" variant="ghost" onClick={onDone}>
          {t("customisation.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** What the customer pays extra, in one line. */
function useSummary() {
  const t = useTranslations("products");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (f: CustomisationField) => {
    const kind = t(`customisation.types.${f.type}` as never);
    const req = f.required ? t("customisation.requiredShort") : t("customisation.optionalShort");
    if (f.type === "text") {
      const extra =
        f.price_delta_paise > 0
          ? ` · ${t("customisation.extra", { amount: formatPaise(f.price_delta_paise, locale) })}`
          : "";
      return `${kind} · ${t("customisation.upTo", { max: f.max_len ?? 0 })} · ${req}${extra}`;
    }
    const opts = (f.options ?? [])
      .map((o) =>
        o.price_delta_paise > 0
          ? `${o.label} (+${formatPaise(o.price_delta_paise, locale)})`
          : o.label,
      )
      .join(", ");
    return `${kind} · ${req} · ${opts}`;
  };
}

export function CustomisationSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const del = useDeleteCustomisationField();
  const summary = useSummary();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const opened = useReturnFocus(editing);
  const open = (key: string) => {
    opened(`field:${key}`);
    setEditing(key);
  };
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const { toast } = useSellerToast();
  const fields = product.customisation_fields;
  const hasFields = fields.length > 0;

  if (!product.can_edit && !hasFields) return null;

  const remove = async (code: string) => {
    setError(null);
    try {
      await del.mutateAsync({
        productId: product.product_id,
        code,
        idempotencyKey: `${crypto.randomUUID()}-${code}`,
      });
      toast({ message: t("customisation.removed"), tone: "success" });
    } catch (err) {
      setError(mapProductError(err));
      throw err; // keeps the confirmation open with the reason
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("customisation.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("customisation.intro")}</p>
      {!hasFields ? (
        <p className="text-sm text-muted-foreground">{t("customisation.empty")}</p>
      ) : null}
      <ul className="space-y-3">
        {fields.map((f) => (
          <li key={f.code} className="space-y-2 border-b border-border pb-3 last:border-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{f.label}</p>
                <p className="text-sm text-muted-foreground">{summary(f)}</p>
              </div>
              {product.can_edit && editing !== f.code ? (
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    data-opener={`field:${f.code}`}
                    onClick={() => open(f.code)}
                    aria-label={`${t("customisation.edit")} ${f.label}`}
                  >
                    {t("customisation.edit")}
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button
                        variant="outline"
                        disabled={del.isPending}
                        onClick={() => setError(null)}
                        aria-label={`${t("customisation.remove")} ${f.label}`}
                      >
                        {t("customisation.remove")}
                      </Button>
                    }
                    title={t("customisation.removeTitle", { name: f.label })}
                    description={t("customisation.removeHint")}
                    confirmLabel={t("customisation.removeYes")}
                    pendingLabel={t("customisation.removing")}
                    cancelLabel={t("customisation.keep")}
                    tone="destructive"
                    onConfirm={() => remove(f.code)}
                    error={error ? t(`errors.${error}` as never) : null}
                  />
                </div>
              ) : null}
            </div>
            {editing === f.code ? (
              <FieldForm product={product} field={f} onDone={() => setEditing(null)} />
            ) : null}
          </li>
        ))}
      </ul>
      {product.can_edit ? (
        editing === "new" ? (
          <FieldForm product={product} onDone={() => setEditing(null)} />
        ) : fields.length < CUSTOMISATION_LIMITS.maxFields ? (
          <Button variant="outline" size="lg" data-opener="field:new" onClick={() => open("new")}>
            {t("customisation.add")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("customisation.limit", { max: CUSTOMISATION_LIMITS.maxFields })}
          </p>
        )
      ) : null}
    </Card>
  );
}
