import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FormMessage,
  Input,
  Select,
  Skeleton,
  Textarea,
  cn,
  focusFirstInvalid,
  inputClassName,
} from "@korza/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { DeskLoadError, DeskQueryError } from "../shell/admin-page";
import {
  useAttributes,
  useCategories,
  useCreateCategory,
  useDeleteAttribute,
  useSaveAttribute,
  useSetCategoryNameHi,
  useUpdateCategory,
} from "./hooks";
import { errorKey, orderTree, parseEnumText, previewFields } from "./helpers";
import { attributeTypes, type AttributeType, type Category, type OwnAttribute } from "./schema";

export function useErrorText() {
  const t = useTranslations("adminCatalogGovernance");
  return (message: string) => t(`error.${errorKey(message)}` as never);
}

export function useLicenceName() {
  const t = useTranslations("adminCatalogGovernance");
  return (code: string) =>
    t.has(`licence.${code}` as never) ? t(`licence.${code}` as never) : code.toUpperCase();
}

/** After a refused submit, move focus to the first field that shows an error (DESIGN 3.6). */
function useFocusInvalid(attempt: number, hasFieldError: boolean) {
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (attempt > 0 && hasFieldError) focusFirstInvalid(formRef.current);
  }, [attempt, hasFieldError]);
  return formRef;
}

function CheckRow({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

/* ---------------------------------------------------------------------- */
/* Category form (create and edit)                                          */
/* ---------------------------------------------------------------------- */

function descendantIds(categories: Category[], id: string): Set<string> {
  const out = new Set<string>([id]);
  for (let i = 0; i < 8; i++)
    for (const c of categories) if (c.parent_id && out.has(c.parent_id)) out.add(c.id);
  return out;
}

function CategoryDialog({
  categories,
  licenceCodes,
  category,
  onClose,
}: {
  categories: Category[];
  licenceCodes: string[];
  category: Category | null;
  onClose: () => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const licenceName = useLicenceName();
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const setHi = useSetCategoryNameHi();
  const w3 = useTranslations("wave3AdminCatalog");
  const editing = category !== null;
  const [name, setName] = useState(category?.name ?? "");
  const [nameHi, setNameHi] = useState(category?.name_hi ?? "");
  const [slug, setSlug] = useState("");
  const [parentId, setParentId] = useState(category?.parent_id ?? "");
  const [wave, setWave] = useState(String(category?.wave ?? 1));
  const [restricted, setRestricted] = useState(category?.restricted ?? false);
  const [active, setActive] = useState(category?.active ?? true);
  const [licences, setLicences] = useState<string[]>(category?.required_licences ?? []);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fieldErrors = ["nameRequired", "slugInvalid", "reasonRequired", "nameHiShort"];
  const fieldError = (key: string) =>
    error === key
      ? key === "nameHiShort"
        ? w3("nameHi.tooShort")
        : t(`categories.${key}` as never)
      : undefined;
  const formRef = useFocusInvalid(attempt, error !== null && fieldErrors.includes(error));
  const fail = (key: string) => {
    setError(key);
    setAttempt((n) => n + 1);
  };
  const blocked = category ? descendantIds(categories, category.id) : new Set<string>();
  const parents = orderTree(categories).filter((c) => c.active && !blocked.has(c.id));
  // the licences already stored stay selectable even if they are not in the vocabulary
  const licenceOptions = [...new Set([...licenceCodes, ...(category?.required_licences ?? [])])];

  const sensitive =
    editing &&
    (active !== category.active ||
      restricted !== category.restricted ||
      Number(wave) !== category.wave ||
      (parentId || null) !== category.parent_id ||
      [...licences].sort().join() !== [...category.required_licences].sort().join());
  const addsGate =
    editing &&
    category.live_products > 0 &&
    ((restricted && !category.restricted) ||
      licences.some((l) => !category.required_licences.includes(l)));
  const pending = create.isPending || update.isPending || setHi.isPending;

  const submit = () => {
    setError(null);
    if (name.trim().length < 2) return fail("nameRequired");
    if (!editing && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug.trim())) return fail("slugInvalid");
    if (sensitive && reason.trim().length < 3) return fail("reasonRequired");
    const done = { onSuccess: onClose, onError: (e: Error) => setError(e.message) };
    if (!editing) {
      create.mutate(
        {
          parentId: parentId || null,
          slug: slug.trim(),
          name: name.trim(),
          wave: Number(wave),
          restricted,
          requiredLicences: licences,
        },
        done,
      );
      return;
    }
    const patch: Record<string, unknown> = {};
    if (name.trim() !== category.name) patch.name = name.trim();
    if ((parentId || null) !== category.parent_id) patch.parent_id = parentId || null;
    if (Number(wave) !== category.wave) patch.wave = Number(wave);
    if (active !== category.active) patch.active = active;
    if (restricted !== category.restricted) patch.restricted = restricted;
    if ([...licences].sort().join() !== [...category.required_licences].sort().join())
      patch.required_licences = licences;
    const hiChanged = nameHi.trim() !== (category.name_hi ?? "");
    if (hiChanged && nameHi.trim() !== "" && nameHi.trim().length < 2) return fail("nameHiShort");
    if (Object.keys(patch).length === 0 && !hiChanged) return onClose();
    const saveHi = () =>
      hiChanged
        ? setHi.mutateAsync({ categoryId: category.id, nameHi })
        : Promise.resolve(undefined);
    const run =
      Object.keys(patch).length > 0
        ? update.mutateAsync({ categoryId: category.id, patch, reason: reason.trim() || null })
        : Promise.resolve(undefined);
    run.then(saveHi).then(onClose, (e: Error) => setError(e.message));
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing ? t("categories.editTitle") : t("categories.newTitle")}
          </DialogTitle>
        </DialogHeader>
        <form
          ref={formRef}
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label={t("categories.nameLabel")} error={fieldError("nameRequired")} required>
            {(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
          {editing ? (
            <Field
              label={w3("nameHi.label")}
              hint={w3("nameHi.hint")}
              error={fieldError("nameHiShort")}
            >
              {(c) => (
                <Input
                  {...c}
                  lang="hi"
                  maxLength={80}
                  value={nameHi}
                  onChange={(e) => setNameHi(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          {editing ? (
            <p className="text-sm text-muted-foreground">
              {t("categories.slugFixed", { slug: category.slug })}
            </p>
          ) : (
            <Field
              label={t("categories.slugLabel")}
              hint={t("categories.slugHint")}
              error={fieldError("slugInvalid")}
              required
            >
              {(c) => <Input {...c} value={slug} onChange={(e) => setSlug(e.target.value)} />}
            </Field>
          )}
          <Field label={t("categories.parentLabel")}>
            {(c) => (
              <Select {...c} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">{t("categories.parentNone")}</option>
                {parents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {"- ".repeat(p.depth - 1)}
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("categories.waveLabel")} hint={t("categories.waveHint")}>
            {(c) => (
              <Select {...c} value={wave} onChange={(e) => setWave(e.target.value)}>
                {[1, 2, 3].map((w) => (
                  <option key={w} value={w}>
                    {t("wave", { n: w })}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("categories.licencesLabel")}</legend>
            <p className="text-sm text-muted-foreground">{t("categories.licencesHint")}</p>
            <div className="flex flex-wrap gap-x-4">
              {licenceOptions.map((code) => (
                <CheckRow
                  key={code}
                  label={licenceName(code)}
                  checked={licences.includes(code)}
                  onChange={(on) =>
                    setLicences(on ? [...licences, code] : licences.filter((l) => l !== code))
                  }
                />
              ))}
            </div>
          </fieldset>
          <CheckRow
            label={t("categories.restrictedLabel")}
            checked={restricted}
            onChange={setRestricted}
          />
          {editing ? (
            <CheckRow label={t("categories.activeLabel")} checked={active} onChange={setActive} />
          ) : null}
          {addsGate ? (
            <Alert variant="info">
              {t("categories.gateImpact", { count: category.live_products })}
            </Alert>
          ) : null}
          {editing && !active && category.active && category.live_products > 0 ? (
            <Alert variant="info">{t("categories.deactivateImpact")}</Alert>
          ) : null}
          {sensitive ? (
            <Field
              label={t("reasonLabel")}
              hint={t("reasonHint")}
              error={fieldError("reasonRequired")}
              required
            >
              {(c) => (
                <Textarea {...c} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}
            </Field>
          ) : null}
          {error && !fieldErrors.includes(error) ? (
            <FormMessage tone="error">{errorText(error)}</FormMessage>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------------------------------------------------------------- */
/* Attributes                                                               */
/* ---------------------------------------------------------------------- */

function AttributeDialog({
  categoryId,
  attribute,
  onClose,
}: {
  categoryId: string;
  attribute: OwnAttribute | null;
  onClose: () => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const save = useSaveAttribute();
  const [code, setCode] = useState(attribute?.code ?? "");
  const [label, setLabel] = useState(attribute?.label ?? "");
  const [type, setType] = useState<AttributeType>(attribute?.type ?? "text");
  const [optionsText, setOptionsText] = useState((attribute?.enum_values ?? []).join("\n"));
  const [labelHi, setLabelHi] = useState(attribute?.label_hi ?? "");
  const [optionsHiText, setOptionsHiText] = useState((attribute?.enum_values_hi ?? []).join("\n"));
  const [required, setRequired] = useState(attribute?.required ?? false);
  const [filterable, setFilterable] = useState(attribute?.filterable ?? false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fieldErrors = ["codeInvalid", "labelRequired", "optionsRequired", "optionsHiMismatch"];
  const fieldError = (key: string) => (error === key ? t(`attributes.${key}` as never) : undefined);
  const formRef = useFocusInvalid(attempt, error !== null && fieldErrors.includes(error));
  const fail = (key: string) => {
    setError(key);
    setAttempt((n) => n + 1);
  };

  const submit = () => {
    setError(null);
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(code.trim())) return fail("codeInvalid");
    if (label.trim() === "") return fail("labelRequired");
    const options = parseEnumText(optionsText);
    if (type === "enum" && options.length === 0) return fail("optionsRequired");
    // Hindi words are optional, but when given there must be one for each choice, in the same order
    const optionsHi = type === "enum" ? parseEnumText(optionsHiText) : [];
    if (optionsHi.length > 0 && optionsHi.length !== options.length)
      return fail("optionsHiMismatch");
    save.mutate(
      {
        categoryId,
        attributeId: attribute?.id ?? null,
        code: code.trim(),
        label: label.trim(),
        type,
        enumValues: type === "enum" ? options : null,
        required,
        filterable,
        labelHi: labelHi.trim(),
        enumValuesHi: optionsHi,
      },
      { onSuccess: onClose, onError: (e) => setError(e.message) },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {attribute ? t("attributes.editTitle") : t("attributes.newTitle")}
          </DialogTitle>
        </DialogHeader>
        <form
          ref={formRef}
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("attributes.codeLabel")}
            hint={t("attributes.codeHint")}
            error={fieldError("codeInvalid")}
            required
          >
            {(c) => (
              <Input
                {...c}
                value={code}
                disabled={attribute !== null}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("attributes.labelLabel")}
            hint={t("attributes.labelHint")}
            error={fieldError("labelRequired")}
            required
          >
            {(c) => <Input {...c} value={label} onChange={(e) => setLabel(e.target.value)} />}
          </Field>
          <Field label={t("attributes.labelHiLabel")} hint={t("attributes.labelHiHint")}>
            {(c) => (
              <Input
                {...c}
                lang="hi"
                maxLength={80}
                value={labelHi}
                onChange={(e) => setLabelHi(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("attributes.typeLabel")}>
            {(c) => (
              <Select
                {...c}
                value={type}
                onChange={(e) => setType(e.target.value as AttributeType)}
              >
                {attributeTypes.map((x) => (
                  <option key={x} value={x}>
                    {t(`attributes.type.${x}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {type === "enum" ? (
            <Field
              label={t("attributes.optionsLabel")}
              hint={t("attributes.optionsHint")}
              error={fieldError("optionsRequired")}
              required
            >
              {(c) => (
                <Textarea
                  {...c}
                  value={optionsText}
                  onChange={(e) => setOptionsText(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          {type === "enum" ? (
            <Field
              label={t("attributes.optionsHiLabel")}
              hint={t("attributes.optionsHiHint")}
              error={fieldError("optionsHiMismatch")}
            >
              {(c) => (
                <Textarea
                  {...c}
                  lang="hi"
                  value={optionsHiText}
                  onChange={(e) => setOptionsHiText(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <CheckRow
            label={t("attributes.requiredLabel")}
            checked={required}
            onChange={setRequired}
          />
          <p className="text-sm text-muted-foreground">{t("attributes.requiredHint")}</p>
          <CheckRow
            label={t("attributes.filterableLabel")}
            checked={filterable}
            onChange={setFilterable}
          />
          <p className="text-sm text-muted-foreground">{t("attributes.filterableHint")}</p>
          {error && !fieldErrors.includes(error) ? (
            <FormMessage tone="error">{errorText(error)}</FormMessage>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {t("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveAttributeDialog({
  attribute,
  onClose,
}: {
  attribute: OwnAttribute;
  onClose: () => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const remove = useDeleteAttribute();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("attributes.removeTitle", { label: attribute.label })}
      description={t("attributes.removeBody", { count: attribute.products_with_value })}
      confirmLabel={t("attributes.removeConfirm")}
      cancelLabel={t("cancel")}
      tone="destructive"
      pending={remove.isPending}
      error={error ? errorText(error) : null}
      onConfirm={() => {
        setError(null);
        if (reason.trim().length < 3) {
          setReasonError(true);
          reasonRef.current?.focus();
          return;
        }
        remove.mutate(
          { attributeId: attribute.id, reason: reason.trim() },
          { onSuccess: onClose, onError: (err) => setError(err.message) },
        );
      }}
    >
      <Field
        label={t("reasonLabel")}
        hint={t("reasonHint")}
        error={reasonError ? t("categories.reasonRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            ref={reasonRef}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(false);
            }}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function SellerFormPreview({
  own,
  inherited,
}: {
  own: OwnAttribute[];
  inherited: {
    code: string;
    label: string;
    type: AttributeType;
    required: boolean;
    enum_values: string[] | null;
  }[];
}) {
  const t = useTranslations("adminCatalogGovernance");
  const fields = previewFields([...inherited, ...own]);
  return (
    <Card className="space-y-2 p-3" aria-label={t("attributes.previewTitle")}>
      <h3 className="text-sm font-semibold">{t("attributes.previewTitle")}</h3>
      <p className="text-sm text-muted-foreground">{t("attributes.previewHint")}</p>
      {fields.length === 0 ? (
        <p className="text-sm">{t("attributes.previewEmpty")}</p>
      ) : (
        <ul className="space-y-2">
          {fields.map((f) => (
            <li key={f.code} className="space-y-1">
              <span className="block text-sm font-medium">
                {f.label}
                {f.required ? <span aria-hidden="true"> *</span> : null}
                {f.required ? (
                  <span className="sr-only"> {t("attributes.requiredWord")}</span>
                ) : null}
              </span>
              {f.kind === "enum" ? (
                <select disabled className={inputClassName} aria-label={f.label}>
                  <option>{t("attributes.previewChoose")}</option>
                  {f.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : f.kind === "bool" ? (
                <select disabled className={inputClassName} aria-label={f.label}>
                  <option>{t("attributes.previewChoose")}</option>
                </select>
              ) : (
                <input
                  disabled
                  aria-label={f.label}
                  className={inputClassName}
                  inputMode={f.kind === "number" ? "decimal" : undefined}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function AttributesPanel({ category }: { category: Category }) {
  const t = useTranslations("adminCatalogGovernance");
  const q = useAttributes(category.id);
  const [editing, setEditing] = useState<OwnAttribute | "new" | null>(null);
  const [removing, setRemoving] = useState<OwnAttribute | null>(null);
  return (
    <section aria-labelledby="attr-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="attr-heading" className="text-base font-semibold">
          {t("attributes.heading")}
        </h2>
        <Button variant="outline" onClick={() => setEditing("new")}>
          {t("attributes.add")}
        </Button>
      </div>
      {q.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {q.isError ? (
        <DeskLoadError
          title={t("attributes.loadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      ) : null}
      {q.data ? (
        <>
          {q.data.own.length === 0 ? (
            <EmptyState title={t("attributes.empty")} hint={t("attributes.emptyHint")} />
          ) : (
            <ul className="space-y-2">
              {q.data.own.map((a) => (
                <li key={a.id}>
                  <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div className="space-y-0.5 text-sm">
                      <p className="font-medium">
                        {a.label} <span className="text-muted-foreground">({a.code})</span>
                      </p>
                      <p className="text-muted-foreground">
                        {t(`attributes.type.${a.type}`)}
                        {a.required ? ` · ${t("attributes.requiredWord")}` : ""}
                        {a.filterable ? ` · ${t("attributes.filterableWord")}` : ""}
                        {` · ${t("attributes.inUse", { count: a.products_with_value })}`}
                      </p>
                      {a.enum_values ? <p>{a.enum_values.join(", ")}</p> : null}
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => setEditing(a)}>
                        {t("edit")}
                      </Button>
                      <Button variant="outline" onClick={() => setRemoving(a)}>
                        {t("attributes.remove")}
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {q.data.inherited.length > 0 ? (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{t("attributes.inheritedHeading")}</h3>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {q.data.inherited.map((a) => (
                  <li key={a.id}>
                    {a.label} ({a.code}) · {t(`attributes.type.${a.type}`)}
                    {a.required ? ` · ${t("attributes.requiredWord")}` : ""} ·{" "}
                    {t("attributes.from", { name: a.from_category })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <SellerFormPreview own={q.data.own} inherited={q.data.inherited} />
        </>
      ) : null}
      {editing ? (
        <AttributeDialog
          categoryId={category.id}
          attribute={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {removing ? (
        <RemoveAttributeDialog attribute={removing} onClose={() => setRemoving(null)} />
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------------- */
/* The tab                                                                  */
/* ---------------------------------------------------------------------- */

export function CategoriesTab() {
  const t = useTranslations("adminCatalogGovernance");
  const licenceName = useLicenceName();
  const q = useCategories();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"new" | "edit" | null>(null);

  if (q.isPending) return <Skeleton className="h-96 w-full" />;
  if (q.isError)
    return (
      <DeskQueryError
        error={q.error}
        title={t("categories.loadError")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  const { categories, licence_codes: licenceCodes, truncated } = q.data;
  const tree = orderTree(categories);
  const selected = categories.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("categories.intro")}</p>
        <Button onClick={() => setDialog("new")}>{t("categories.new")}</Button>
      </div>
      {truncated ? <Alert variant="info">{t("categories.truncated")}</Alert> : null}
      {categories.length === 0 ? (
        <EmptyState title={t("categories.empty")} hint={t("categories.emptyHint")} />
      ) : (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <nav aria-label={t("categories.treeLabel")}>
            <ul className="space-y-1">
              {tree.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    aria-pressed={c.id === selectedId}
                    onClick={() => setSelectedId(c.id)}
                    style={{ paddingLeft: `${0.75 + (c.depth - 1) * 1.25}rem` }}
                    className={cn(
                      "flex min-h-11 w-full flex-wrap items-center gap-x-2 rounded-md border px-3 text-left text-sm",
                      c.id === selectedId ? "border-primary bg-primary/10" : "border-border",
                      !c.active && "text-muted-foreground",
                    )}
                  >
                    <span className="font-medium">{c.name}</span>
                    {c.name_hi ? (
                      <span lang="hi" className="text-sm text-muted-foreground">
                        {c.name_hi}
                      </span>
                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {t("wave", { n: c.wave })}
                      {c.active ? "" : ` · ${t("categories.inactive")}`}
                      {c.restricted ? ` · ${t("categories.restricted")}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <div className="space-y-4">
            {selected ? (
              <>
                <Card className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-semibold">{selected.name}</h2>
                    <Button variant="outline" onClick={() => setDialog("edit")}>
                      {t("edit")}
                    </Button>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                    <dt className="text-muted-foreground">{t("categories.slugLabel")}</dt>
                    <dd>{selected.slug}</dd>
                    <dt className="text-muted-foreground">{t("categories.waveLabel")}</dt>
                    <dd>{t("wave", { n: selected.wave })}</dd>
                    <dt className="text-muted-foreground">{t("categories.statusLabel")}</dt>
                    <dd>
                      {selected.active ? t("categories.active") : t("categories.inactive")}
                      {selected.restricted ? ` · ${t("categories.restricted")}` : ""}
                    </dd>
                    <dt className="text-muted-foreground">{t("categories.licencesLabel")}</dt>
                    <dd>
                      {selected.required_licences.length === 0
                        ? t("categories.noLicences")
                        : selected.required_licences.map(licenceName).join(", ")}
                    </dd>
                    <dt className="text-muted-foreground">{t("categories.liveLabel")}</dt>
                    <dd>
                      {t("categories.liveCounts", {
                        products: selected.live_products,
                        sellers: selected.live_sellers,
                      })}
                    </dd>
                  </dl>
                </Card>
                <AttributesPanel category={selected} />
              </>
            ) : (
              <EmptyState title={t("categories.selectHint")} className="py-6" />
            )}
          </div>
        </div>
      )}
      {dialog ? (
        <CategoryDialog
          categories={categories}
          licenceCodes={licenceCodes}
          category={dialog === "edit" ? selected : null}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}
