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
  DigitsInput,
  EmptyState,
  Field,
  Input,
  PaginationNav,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
  inputClassName,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  deriveHsnRateStatus,
  INITIAL_ATTRIBUTES,
  INITIAL_CATEGORIES,
  INITIAL_HSN_RATES,
  INITIAL_KEYWORDS,
  INITIAL_TAKEDOWNS,
  type AttributeTemplate,
  type AttributeType,
  type BannedKeyword,
  type Category,
  type HsnRate,
  type KeywordClaimType,
  type TakedownCase,
  type TakedownKind,
  type TakedownStatus,
} from "./mock";

const LOCALE = "en" as const;
const PAGE_SIZE = 5;
const LICENCE_OPTIONS = ["fssai", "bis", "legal_metrology", "cosmetics_licence"] as const;
const ATTRIBUTE_TYPES: AttributeType[] = ["text", "number", "enum", "bool"];
const CLAIM_TYPES: KeywordClaimType[] = [
  "gi_tag",
  "handloom",
  "handmade",
  "medical_claim",
  "other",
];
const TAKEDOWN_KINDS: TakedownKind[] = ["duplicate_merge", "ip_counterfeit"];
const TAKEDOWN_STATUSES: TakedownStatus[] = ["open", "action_taken", "dismissed"];

type Tab = "categories" | "hsn" | "takedowns";
const TABS: Tab[] = ["categories", "hsn", "takedowns"];

const bpsToPercentLabel = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../fees/fees-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminCatalogGovernance");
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
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showError ? t("reasonRequired") : undefined}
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
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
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
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

/* ---------------------------------------------------------------------- */
/* Categories & Attributes                                                  */
/* ---------------------------------------------------------------------- */

type CategoryFormState = {
  name: string;
  slug: string;
  parentId: string;
  wave: "1" | "2" | "3";
  requiredLicences: string[];
  restricted: boolean;
};

function emptyCategoryForm(): CategoryFormState {
  return { name: "", slug: "", parentId: "", wave: "1", requiredLicences: [], restricted: false };
}

function CategoryDialog({
  open,
  onClose,
  onSave,
  categories,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (form: CategoryFormState) => void;
  categories: Category[];
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [form, setForm] = useState<CategoryFormState>(emptyCategoryForm());
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setForm(emptyCategoryForm());
          setError(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("categories.addCategoryTitle")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.name.trim() === "" || form.slug.trim() === "") {
              setError(t("categories.nameRequired"));
              return;
            }
            onSave(form);
            setForm(emptyCategoryForm());
            setError(null);
          }}
        >
          <Field label={t("categories.nameLabel")}>
            {(c) => (
              <Input
                {...c}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("categories.slugLabel")}>
            {(c) => (
              <Input
                {...c}
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("categories.parentLabel")}>
            {(c) => (
              <select
                {...c}
                className={inputClassName}
                value={form.parentId}
                onChange={(e) => setForm({ ...form, parentId: e.target.value })}
              >
                <option value="">{t("categories.parentNone")}</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={t("categories.waveFieldLabel")}>
            {(c) => (
              <select
                {...c}
                className={inputClassName}
                value={form.wave}
                onChange={(e) =>
                  setForm({ ...form, wave: e.target.value as CategoryFormState["wave"] })
                }
              >
                {(["1", "2", "3"] as const).map((w) => (
                  <option key={w} value={w}>
                    {t("categories.waveLabel", { wave: w })}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("categories.licencesLabel")}</legend>
            {LICENCE_OPTIONS.map((licence) => (
              <label key={licence} className="flex items-center gap-2 text-sm">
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
                {t(`categories.licence.${licence}`)}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.restricted}
              onChange={(e) => setForm({ ...form, restricted: e.target.checked })}
            />
            {t("categories.restrictedLabel")}
          </label>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit">{t("categories.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type AttributeFormState = {
  code: string;
  label: string;
  type: AttributeType;
  enumValuesText: string;
  required: boolean;
  filterable: boolean;
};

function emptyAttributeForm(): AttributeFormState {
  return {
    code: "",
    label: "",
    type: "text",
    enumValuesText: "",
    required: false,
    filterable: false,
  };
}

function AttributeDialog({
  open,
  onClose,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (form: AttributeFormState) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [form, setForm] = useState<AttributeFormState>(emptyAttributeForm());
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
          setForm(emptyAttributeForm());
          setError(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("categories.addAttributeTitle")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.code.trim() === "" || form.label.trim() === "") {
              setError(t("categories.attributeFieldsRequired"));
              return;
            }
            onSave(form);
            setForm(emptyAttributeForm());
            setError(null);
          }}
        >
          <Field label={t("categories.codeLabel")}>
            {(c) => (
              <Input
                {...c}
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("categories.labelLabel")}>
            {(c) => (
              <Input
                {...c}
                value={form.label}
                onChange={(e) => setForm({ ...form, label: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("categories.typeLabel")}>
            {(c) => (
              <select
                {...c}
                className={inputClassName}
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value as AttributeType })}
              >
                {ATTRIBUTE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`categories.type.${type}`)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {form.type === "enum" ? (
            <Field label={t("categories.enumValuesLabel")} hint={t("categories.enumValuesHint")}>
              {(c) => (
                <Input
                  {...c}
                  value={form.enumValuesText}
                  onChange={(e) => setForm({ ...form, enumValuesText: e.target.value })}
                />
              )}
            </Field>
          ) : null}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.required}
              onChange={(e) => setForm({ ...form, required: e.target.checked })}
            />
            {t("categories.requiredLabel")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.filterable}
              onChange={(e) => setForm({ ...form, filterable: e.target.checked })}
            />
            {t("categories.filterableLabel")}
          </label>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit">{t("categories.save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CategoryRow({
  category,
  depth,
  selected,
  onSelect,
}: {
  category: Category;
  depth: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-sm",
          selected ? "border-primary bg-primary/10" : "border-border bg-background hover:bg-accent",
        )}
        style={{ marginLeft: depth * 16 }}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{category.name}</span>
          <span className="text-muted-foreground">
            {t("categories.waveLabel", { wave: category.wave })}
          </span>
          {category.restricted ? (
            <span className="rounded-md border border-warning/50 bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
              {t("categories.restrictedChip")}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

function CategoryTree({
  categories,
  selectedId,
  onSelect,
}: {
  categories: Category[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const roots = categories.filter((c) => c.parentId === null);
  return (
    <ul className="space-y-1">
      {roots.map((root) => {
        const children = categories.filter((c) => c.parentId === root.id);
        return (
          <div key={root.id} className="space-y-1">
            <CategoryRow
              category={root}
              depth={0}
              selected={selectedId === root.id}
              onSelect={() => onSelect(root.id)}
            />
            {children.map((child) => (
              <CategoryRow
                key={child.id}
                category={child}
                depth={1}
                selected={selectedId === child.id}
                onSelect={() => onSelect(child.id)}
              />
            ))}
          </div>
        );
      })}
    </ul>
  );
}

function AttributesPanel({
  categoryId,
  attributes,
  onAdd,
}: {
  categoryId: string | null;
  attributes: AttributeTemplate[];
  onAdd: (attr: AttributeFormState) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [dialogOpen, setDialogOpen] = useState(false);
  if (categoryId === null) {
    return <p className="text-sm text-muted-foreground">{t("categories.selectCategoryHint")}</p>;
  }
  const items = attributes.filter((a) => a.categoryId === categoryId);
  return (
    <div className="space-y-3">
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("categories.attributesEmpty")}</p>
      ) : (
        <ul className="space-y-2">
          {items.map((a) => (
            <li key={a.id}>
              <Card className="space-y-1 p-3 text-sm">
                <p className="font-medium">{a.label}</p>
                <p className="text-muted-foreground">
                  {a.code} · {t(`categories.type.${a.type}`)}
                  {a.enumValues ? ` (${a.enumValues.join(", ")})` : ""}
                </p>
                <p className="flex gap-2 text-muted-foreground">
                  {a.required ? t("categories.requiredLabel") : null}
                  {a.filterable ? t("categories.filterableLabel") : null}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Button variant="outline" onClick={() => setDialogOpen(true)}>
        {t("categories.addAttribute")}
      </Button>
      <AttributeDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSave={(form) => {
          onAdd(form);
          setDialogOpen(false);
        }}
      />
    </div>
  );
}

function CategoriesTab({
  categories,
  attributes,
  onAddCategory,
  onAddAttribute,
}: {
  categories: Category[];
  attributes: AttributeTemplate[];
  onAddCategory: (form: CategoryFormState) => void;
  onAddAttribute: (categoryId: string, form: AttributeFormState) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section
        heading={
          <span className="flex items-center justify-between">
            {t("categories.treeHeading")}
            <Button variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
              {t("categories.addCategory")}
            </Button>
          </span>
        }
      >
        <CategoryTree categories={categories} selectedId={selectedId} onSelect={setSelectedId} />
      </Section>
      <Section heading={t("categories.attributesHeading")}>
        <AttributesPanel
          categoryId={selectedId}
          attributes={attributes}
          onAdd={(form) => {
            if (selectedId) onAddAttribute(selectedId, form);
          }}
        />
      </Section>
      <CategoryDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSave={(form) => {
          onAddCategory(form);
          setDialogOpen(false);
        }}
        categories={categories}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* HSN & GST Master                                                         */
/* ---------------------------------------------------------------------- */

function HsnRows({ rates }: { rates: HsnRate[] }) {
  const t = useTranslations("adminCatalogGovernance");
  const [now] = useState(() => Date.now());
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("hsn.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("hsn.columns.hsnCode")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("hsn.columns.rate")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("hsn.columns.effective")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("hsn.columns.makerChecker")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("hsn.columns.status")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rates.map((r) => {
              const status = deriveHsnRateStatus(r, now);
              return (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                    {r.hsnCode}
                    <p className="text-sm font-normal text-muted-foreground">{r.label}</p>
                  </th>
                  <td className="px-3 py-2 tabular-nums">
                    {t("hsn.rateAndCess", {
                      rate: bpsToPercentLabel(r.rateBps),
                      cess: bpsToPercentLabel(r.cessBps),
                    })}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatDateTime(r.validFrom, LOCALE)}
                    {" – "}
                    {r.validTo ? formatDateTime(r.validTo, LOCALE) : t("hsn.openEnded")}
                  </td>
                  <td className="px-3 py-2">
                    {r.approvedBy
                      ? t("hsn.approvedBy", { name: r.approvedBy })
                      : t("hsn.awaitingApproval")}
                  </td>
                  <td className="px-3 py-2">
                    <StatusChip
                      machine="hsn_rate"
                      status={status}
                      label={t(`hsn.status.${status}`)}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {rates.map((r) => {
          const status = deriveHsnRateStatus(r, now);
          return (
            <li key={r.id}>
              <Card className="space-y-1 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium tabular-nums">{r.hsnCode}</p>
                  <StatusChip
                    machine="hsn_rate"
                    status={status}
                    label={t(`hsn.status.${status}`)}
                  />
                </div>
                <p className="text-sm text-muted-foreground">{r.label}</p>
                <p className="text-sm tabular-nums">
                  {t("hsn.rateAndCess", {
                    rate: bpsToPercentLabel(r.rateBps),
                    cess: bpsToPercentLabel(r.cessBps),
                  })}
                </p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  {formatDateTime(r.validFrom, LOCALE)}
                  {" – "}
                  {r.validTo ? formatDateTime(r.validTo, LOCALE) : t("hsn.openEnded")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {r.approvedBy
                    ? t("hsn.approvedBy", { name: r.approvedBy })
                    : t("hsn.awaitingApproval")}
                </p>
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}

type HsnFormState = {
  hsnCode: string;
  label: string;
  rateBps: string;
  cessBps: string;
  validFrom: string;
  validTo: string;
};

function emptyHsnForm(): HsnFormState {
  return { hsnCode: "", label: "", rateBps: "", cessBps: "0", validFrom: "", validTo: "" };
}

function NewHsnRateDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (form: HsnFormState, reason: string) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [form, setForm] = useState<HsnFormState>(emptyHsnForm());
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [errors, setErrors] = useState<{ hsnCode?: string; rate?: string; validFrom?: string }>({});

  const reset = () => {
    setForm(emptyHsnForm());
    setStep("form");
    setErrors({});
  };

  const validate = (): boolean => {
    const next: typeof errors = {};
    if (!/^\d{4,8}$/.test(form.hsnCode.trim())) next.hsnCode = t("hsn.hsnCodeInvalid");
    const rate = Number(form.rateBps);
    if (!Number.isInteger(rate) || rate < 0 || rate > 2800) next.rate = t("hsn.rateInvalid");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.validFrom.trim()))
      next.validFrom = t("hsn.validFromInvalid");
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  return (
    <>
      <Dialog
        open={open && step === "form"}
        onOpenChange={(next) => {
          if (!next) {
            onClose();
            reset();
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("hsn.addDialogTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (validate()) setStep("confirm");
            }}
          >
            <Field label={t("hsn.hsnCodeLabel")} hint={t("hsn.hsnCodeHint")} error={errors.hsnCode}>
              {(c) => (
                <Input
                  {...c}
                  value={form.hsnCode}
                  onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("hsn.labelLabel")}>
              {(c) => (
                <Input
                  {...c}
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("hsn.rateLabel")} hint={t("hsn.rateHint")} error={errors.rate}>
              {(c) => (
                <DigitsInput
                  {...c}
                  maxDigits={4}
                  value={form.rateBps}
                  onValueChange={(v) => setForm({ ...form, rateBps: v })}
                />
              )}
            </Field>
            <Field label={t("hsn.cessLabel")} hint={t("hsn.cessHint")}>
              {(c) => (
                <DigitsInput
                  {...c}
                  maxDigits={4}
                  value={form.cessBps}
                  onValueChange={(v) => setForm({ ...form, cessBps: v })}
                />
              )}
            </Field>
            <Field
              label={t("hsn.validFromLabel")}
              hint={t("hsn.validFromHint")}
              error={errors.validFrom}
            >
              {(c) => (
                <Input
                  {...c}
                  value={form.validFrom}
                  onChange={(e) => setForm({ ...form, validFrom: e.target.value })}
                  placeholder="YYYY-MM-DD"
                />
              )}
            </Field>
            <Field label={t("hsn.validToLabel")} hint={t("hsn.validToHint")}>
              {(c) => (
                <Input
                  {...c}
                  value={form.validTo}
                  onChange={(e) => setForm({ ...form, validTo: e.target.value })}
                  placeholder="YYYY-MM-DD"
                />
              )}
            </Field>
            <DialogFooter>
              <Button type="submit">{t("hsn.continue")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog
        open={open && step === "confirm"}
        title={t("hsn.confirmTitle", { hsnCode: form.hsnCode })}
        description={t("hsn.confirmBody")}
        onCancel={() => setStep("form")}
        onConfirm={(reason) => {
          onCreate(form, reason);
          onClose();
          reset();
        }}
      />
    </>
  );
}

function HsnTab({
  rates,
  onCreate,
}: {
  rates: HsnRate[];
  onCreate: (form: HsnFormState, reason: string) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <div className="space-y-4">
      <Button onClick={() => setDialogOpen(true)}>{t("hsn.addButton")}</Button>
      {rates.length === 0 ? (
        <EmptyState title={t("hsn.empty")} hint={t("hsn.emptyHint")} />
      ) : (
        <HsnRows rates={rates} />
      )}
      <NewHsnRateDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreate={(form, reason) => {
          onCreate(form, reason);
          setDialogOpen(false);
        }}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* Takedowns & Keywords                                                     */
/* ---------------------------------------------------------------------- */

type KeywordFormState = {
  term: string;
  claimType: KeywordClaimType;
  action: "blocked" | "flagged";
};

function emptyKeywordForm(): KeywordFormState {
  return { term: "", claimType: "other", action: "blocked" };
}

function KeywordsPanel({
  keywords,
  onAdd,
  onRemove,
}: {
  keywords: BannedKeyword[];
  onAdd: (form: KeywordFormState) => void;
  onRemove: (id: string, reason: string) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<KeywordFormState>(emptyKeywordForm());
  const [removeId, setRemoveId] = useState<string | null>(null);
  const removing = keywords.find((k) => k.id === removeId) ?? null;

  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {keywords.map((k) => (
          <li key={k.id}>
            <Card className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
              <span>
                <span className="font-medium">{k.term}</span>{" "}
                <span className="text-muted-foreground">
                  · {t(`takedowns.claimType.${k.claimType}`)} · {t(`takedowns.action.${k.action}`)}
                </span>
              </span>
              <Button variant="outline" size="sm" onClick={() => setRemoveId(k.id)}>
                {t("takedowns.removeKeyword")}
              </Button>
            </Card>
          </li>
        ))}
      </ul>
      <Button variant="outline" onClick={() => setDialogOpen(true)}>
        {t("takedowns.addKeyword")}
      </Button>
      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (!next) {
            setDialogOpen(false);
            setForm(emptyKeywordForm());
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("takedowns.addKeywordTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (form.term.trim() === "") return;
              onAdd(form);
              setForm(emptyKeywordForm());
              setDialogOpen(false);
            }}
          >
            <Field label={t("takedowns.termLabel")}>
              {(c) => (
                <Input
                  {...c}
                  value={form.term}
                  onChange={(e) => setForm({ ...form, term: e.target.value })}
                />
              )}
            </Field>
            <Field label={t("takedowns.claimTypeLabel")}>
              {(c) => (
                <select
                  {...c}
                  className={inputClassName}
                  value={form.claimType}
                  onChange={(e) =>
                    setForm({ ...form, claimType: e.target.value as KeywordClaimType })
                  }
                >
                  {CLAIM_TYPES.map((ct) => (
                    <option key={ct} value={ct}>
                      {t(`takedowns.claimType.${ct}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={t("takedowns.actionLabel")}>
              {(c) => (
                <select
                  {...c}
                  className={inputClassName}
                  value={form.action}
                  onChange={(e) =>
                    setForm({ ...form, action: e.target.value as "blocked" | "flagged" })
                  }
                >
                  {(["blocked", "flagged"] as const).map((a) => (
                    <option key={a} value={a}>
                      {t(`takedowns.action.${a}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <DialogFooter>
              <Button type="submit">{t("takedowns.add")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmActionDialog
        open={removing !== null}
        title={t("takedowns.removeKeywordTitle", { term: removing?.term ?? "" })}
        description={t("takedowns.removeKeywordBody")}
        onCancel={() => setRemoveId(null)}
        onConfirm={(reason) => {
          if (removing) onRemove(removing.id, reason);
          setRemoveId(null);
        }}
      />
    </div>
  );
}

function CaseRows({ items, onOpen }: { items: TakedownCase[]; onOpen: (id: string) => void }) {
  const t = useTranslations("adminCatalogGovernance");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("takedowns.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("takedowns.columns.listing")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("takedowns.columns.kind")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("takedowns.columns.status")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {c.listingTitle}
                  </button>
                  <p className="text-sm font-normal text-muted-foreground">{c.sellerName}</p>
                </th>
                <td className="px-3 py-2">{t(`takedowns.kind.${c.kind}`)}</td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="takedown_case"
                    status={c.status}
                    label={t(`takedowns.status.${c.status}`)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpen(c.id)}
                  className="font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {c.listingTitle}
                </button>
                <StatusChip
                  machine="takedown_case"
                  status={c.status}
                  label={t(`takedowns.status.${c.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {c.sellerName} · {t(`takedowns.kind.${c.kind}`)}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

function CaseFilterPills({
  kind,
  status,
  onKind,
  onStatus,
}: {
  kind: TakedownKind | undefined;
  status: TakedownStatus | undefined;
  onKind: (k: TakedownKind | undefined) => void;
  onStatus: (s: TakedownStatus | undefined) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const pill = (active: boolean) =>
    cn(
      "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
      active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
    );
  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t("takedowns.kindFilterLabel")}
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          className={pill(kind === undefined)}
          onClick={() => onKind(undefined)}
        >
          {t("takedowns.filterAll")}
        </button>
        {TAKEDOWN_KINDS.map((k) => (
          <button key={k} type="button" className={pill(kind === k)} onClick={() => onKind(k)}>
            {t(`takedowns.kind.${k}`)}
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label={t("takedowns.statusFilterLabel")}
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          className={pill(status === undefined)}
          onClick={() => onStatus(undefined)}
        >
          {t("takedowns.filterAll")}
        </button>
        {TAKEDOWN_STATUSES.map((s) => (
          <button key={s} type="button" className={pill(status === s)} onClick={() => onStatus(s)}>
            {t(`takedowns.status.${s}`)}
          </button>
        ))}
      </div>
    </div>
  );
}

function CaseDetailSheet({
  caseItem,
  onClose,
  onDecide,
}: {
  caseItem: TakedownCase | null;
  onClose: () => void;
  onDecide: (id: string, status: TakedownStatus, note: string) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [flow, setFlow] = useState<"merge" | "takedown" | "dismiss" | null>(null);

  if (caseItem === null) return null;
  const c = caseItem;

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{c.listingTitle}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>
        <div className="space-y-6">
          <Section
            heading={
              <StatusChip
                machine="takedown_case"
                status={c.status}
                label={t(`takedowns.status.${c.status}`)}
              />
            }
          >
            <p className="text-sm text-muted-foreground">
              {c.sellerName} · {t(`takedowns.kind.${c.kind}`)}
            </p>
          </Section>
          <Section heading={t("takedowns.headingCase")}>
            <Card className="space-y-1 p-3 text-sm">
              <p>{c.reason}</p>
              <p className="text-muted-foreground">
                {t("takedowns.reporterLine", { reporter: c.reporter })}
              </p>
              <p className="text-muted-foreground tabular-nums">
                {formatDateTime(c.createdAt, LOCALE)}
              </p>
            </Card>
          </Section>
          <Section heading={t("takedowns.headingEvidence")}>
            <Card className="space-y-1 p-3 text-sm">
              <p>{c.evidenceNote}</p>
              {c.mergeIntoListingTitle ? (
                <p className="text-muted-foreground">
                  {t("takedowns.mergeInto", { title: c.mergeIntoListingTitle })}
                </p>
              ) : null}
            </Card>
          </Section>
          <Section heading={t("takedowns.headingDecision")}>
            {c.decidedBy && c.decidedAt ? (
              <Card className="space-y-1 p-3 text-sm">
                <p>{c.decisionNote}</p>
                <p className="text-muted-foreground tabular-nums">
                  {t("takedowns.decidedLine", {
                    by: c.decidedBy,
                    when: formatDateTime(c.decidedAt, LOCALE),
                  })}
                </p>
              </Card>
            ) : (
              <p className="text-sm text-muted-foreground">{t("takedowns.noDecision")}</p>
            )}
          </Section>
          {c.status === "open" ? (
            <Section heading={t("takedowns.headingActions")}>
              <div className="flex flex-wrap gap-2">
                {c.kind === "duplicate_merge" ? (
                  <Button variant="outline" onClick={() => setFlow("merge")}>
                    {t("takedowns.mergeAction")}
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => setFlow("takedown")}>
                    {t("takedowns.takedownAction")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => setFlow("dismiss")}>
                  {t("takedowns.dismissAction")}
                </Button>
              </div>
            </Section>
          ) : null}
        </div>
        <SheetFooter>
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("takedowns.backToList")}
          </button>
        </SheetFooter>
      </SheetContent>
      <ConfirmActionDialog
        open={flow === "merge"}
        title={t("takedowns.mergeActionTitle")}
        description={t("takedowns.mergeActionBody")}
        onCancel={() => setFlow(null)}
        onConfirm={(reason) => {
          onDecide(c.id, "action_taken", reason);
          setFlow(null);
        }}
      />
      <ConfirmActionDialog
        open={flow === "takedown"}
        title={t("takedowns.takedownActionTitle")}
        description={t("takedowns.takedownActionBody")}
        onCancel={() => setFlow(null)}
        onConfirm={(reason) => {
          onDecide(c.id, "action_taken", reason);
          setFlow(null);
        }}
      />
      <ConfirmActionDialog
        open={flow === "dismiss"}
        title={t("takedowns.dismissActionTitle")}
        description={t("takedowns.dismissActionBody")}
        onCancel={() => setFlow(null)}
        onConfirm={(reason) => {
          onDecide(c.id, "dismissed", reason);
          setFlow(null);
        }}
      />
    </Sheet>
  );
}

function TakedownsTab({
  keywords,
  cases,
  onAddKeyword,
  onRemoveKeyword,
  onDecideCase,
}: {
  keywords: BannedKeyword[];
  cases: TakedownCase[];
  onAddKeyword: (form: KeywordFormState) => void;
  onRemoveKeyword: (id: string, reason: string) => void;
  onDecideCase: (id: string, status: TakedownStatus, note: string) => void;
}) {
  const t = useTranslations("adminCatalogGovernance");
  const [kind, setKind] = useState<TakedownKind | undefined>(undefined);
  const [status, setStatus] = useState<TakedownStatus | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  const filtered = cases.filter(
    (c) => (kind === undefined || c.kind === kind) && (status === undefined || c.status === status),
  );
  const offset = (page - 1) * PAGE_SIZE;
  const items = filtered.slice(offset, offset + PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + items.length < filtered.length;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  return (
    <div className="space-y-6">
      <Section heading={t("takedowns.keywordsHeading")}>
        <KeywordsPanel keywords={keywords} onAdd={onAddKeyword} onRemove={onRemoveKeyword} />
      </Section>
      <Section heading={t("takedowns.queueHeading")}>
        <div className="space-y-4">
          <CaseFilterPills
            kind={kind}
            status={status}
            onKind={(k) => {
              setKind(k);
              setPage(1);
            }}
            onStatus={(s) => {
              setStatus(s);
              setPage(1);
            }}
          />
          {items.length === 0 ? (
            <EmptyState title={t("takedowns.empty")} hint={t("takedowns.emptyHint")} />
          ) : (
            <>
              <CaseRows items={items} onOpen={setOpenId} />
              <PaginationNav
                label={t("pager.label")}
                prev={{ href: "#", label: t("pager.previous") }}
                next={{ href: "#", label: t("pager.next") }}
                status={t("showing", { shown: offset + items.length, total: filtered.length })}
                renderLink={({ side }) =>
                  side === "prev" ? (
                    <button
                      type="button"
                      className={btn(!hasPrev)}
                      disabled={!hasPrev}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      {t("pager.previous")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={btn(!hasNext)}
                      disabled={!hasNext}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      {t("pager.next")}
                    </button>
                  )
                }
              />
            </>
          )}
        </div>
      </Section>
      <CaseDetailSheet
        caseItem={cases.find((c) => c.id === openId) ?? null}
        onClose={() => setOpenId(null)}
        onDecide={onDecideCase}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------- */
/* Top-level view                                                           */
/* ---------------------------------------------------------------------- */

export function CatalogGovernanceView() {
  const t = useTranslations("adminCatalogGovernance");
  const [tab, setTab] = useState<Tab>("categories");
  const [categories, setCategories] = useState<Category[]>(INITIAL_CATEGORIES);
  const [attributes, setAttributes] = useState<AttributeTemplate[]>(INITIAL_ATTRIBUTES);
  const [hsnRates, setHsnRates] = useState<HsnRate[]>(INITIAL_HSN_RATES);
  const [keywords, setKeywords] = useState<BannedKeyword[]>(INITIAL_KEYWORDS);
  const [cases, setCases] = useState<TakedownCase[]>(INITIAL_TAKEDOWNS);

  const addCategory = (form: CategoryFormState) => {
    setCategories((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        parentId: form.parentId === "" ? null : form.parentId,
        slug: form.slug,
        name: form.name,
        wave: Number(form.wave) as Category["wave"],
        requiredLicences: form.requiredLicences,
        restricted: form.restricted,
        active: true,
      },
    ]);
  };

  const addAttribute = (categoryId: string, form: AttributeFormState) => {
    setAttributes((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        categoryId,
        code: form.code,
        label: form.label,
        type: form.type,
        enumValues:
          form.type === "enum"
            ? form.enumValuesText
                .split(",")
                .map((v) => v.trim())
                .filter((v) => v !== "")
            : null,
        required: form.required,
        filterable: form.filterable,
      },
    ]);
  };

  const addHsnRate = (form: HsnFormState) => {
    setHsnRates((prev) => [
      {
        id: crypto.randomUUID(),
        hsnCode: form.hsnCode.trim(),
        label: form.label.trim(),
        rateBps: Number(form.rateBps),
        cessBps: form.cessBps.trim() === "" ? 0 : Number(form.cessBps),
        validFrom: new Date(`${form.validFrom}T00:00:00Z`).toISOString(),
        validTo:
          form.validTo.trim() === "" ? null : new Date(`${form.validTo}T00:00:00Z`).toISOString(),
        sourceRef: null,
        createdBy: "You (Admin)",
        approvedBy: null,
      },
      ...prev,
    ]);
  };

  const addKeyword = (form: KeywordFormState) => {
    setKeywords((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        term: form.term.trim(),
        claimType: form.claimType,
        action: form.action,
        addedBy: "You (Admin)",
        addedAt: new Date().toISOString(),
      },
    ]);
  };

  const removeKeyword = (id: string) => {
    setKeywords((prev) => prev.filter((k) => k.id !== id));
  };

  const decideCase = (id: string, status: TakedownStatus, note: string) => {
    setCases((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              status,
              decidedBy: "You (Admin)",
              decidedAt: new Date().toISOString(),
              decisionNote: note,
            }
          : c,
      ),
    );
  };

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("title")} className="flex flex-wrap gap-2">
        {TABS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
          >
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "categories" ? (
        <CategoriesTab
          categories={categories}
          attributes={attributes}
          onAddCategory={addCategory}
          onAddAttribute={addAttribute}
        />
      ) : null}
      {tab === "hsn" ? <HsnTab rates={hsnRates} onCreate={(form) => addHsnRate(form)} /> : null}
      {tab === "takedowns" ? (
        <TakedownsTab
          keywords={keywords}
          cases={cases}
          onAddKeyword={addKeyword}
          onRemoveKeyword={(id) => removeKeyword(id)}
          onDecideCase={decideCase}
        />
      ) : null}
    </div>
  );
}
