import { formatPaise } from "@korza/shared";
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
  StatusChip,
  Textarea,
  cn,
  formatDateTime,
  inputClassName,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  CATEGORIES,
  CATEGORY_BANDS,
  GST_ON_COMMISSION_BPS,
  PRODUCTS,
  commissionPaise,
  deriveRateStatus,
  INITIAL_RATES,
  INITIAL_REQUESTS,
  type CommissionRate,
  type CommissionRateRequest,
  type CommissionScope,
} from "./mock";

const LOCALE = "en" as const;
const PAGE_SIZE = 5;

const bpsToPercentLabel = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/** The mandatory-reason + maker-checker confirmation shared by every desk action (same pattern as
 * ../returns/return-detail-view.tsx's ConfirmActionDialog). */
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
  const t = useTranslations("adminFees");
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

// ---------------------------------------------------------------------------------------------------------
// Commission Rates tab

function RateRows({ rates, now }: { rates: CommissionRate[]; now: number }) {
  const t = useTranslations("adminFees");
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("rates.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("rates.columns.scope")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("rates.columns.rate")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("rates.columns.effective")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("rates.columns.noticeDays")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("rates.columns.status")}
              </th>
            </tr>
          </thead>
          <tbody>
            {rates.map((r) => {
              const status = deriveRateStatus(r, now);
              return (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.scopeLabel}
                    {r.label ? (
                      <span className="ml-2 inline-flex items-center rounded-md border border-info/50 bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
                        {r.label}
                      </span>
                    ) : null}
                    <p className="text-sm font-normal text-muted-foreground">
                      {t(`rates.scopeKind.${r.scope}`)}
                    </p>
                  </th>
                  <td className="px-3 py-2 tabular-nums">
                    {bpsToPercentLabel(r.rateBps)} / {r.rateBps} bps
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatDateTime(r.validFrom, LOCALE)}
                    {" – "}
                    {r.validTo ? formatDateTime(r.validTo, LOCALE) : t("rates.openEnded")}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {r.noticeDays === null
                      ? t("rates.noNotice")
                      : t("rates.days", { count: r.noticeDays })}
                  </td>
                  <td className="px-3 py-2">
                    <StatusChip
                      machine="commission_rate"
                      status={status}
                      label={t(`rates.status.${status}`)}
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
          const status = deriveRateStatus(r, now);
          return (
            <li key={r.id}>
              <Card className="space-y-1 p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{r.scopeLabel}</p>
                  <StatusChip
                    machine="commission_rate"
                    status={status}
                    label={t(`rates.status.${status}`)}
                  />
                </div>
                <p className="text-sm text-muted-foreground">{t(`rates.scopeKind.${r.scope}`)}</p>
                <p className="text-sm tabular-nums">
                  {bpsToPercentLabel(r.rateBps)} / {r.rateBps} bps
                </p>
                {r.label ? (
                  <span className="inline-flex items-center rounded-md border border-info/50 bg-info/10 px-2 py-0.5 text-xs font-medium text-info">
                    {r.label}
                  </span>
                ) : null}
                <p className="text-sm text-muted-foreground tabular-nums">
                  {formatDateTime(r.validFrom, LOCALE)}
                  {" – "}
                  {r.validTo ? formatDateTime(r.validTo, LOCALE) : t("rates.openEnded")}
                </p>
              </Card>
            </li>
          );
        })}
      </ul>
    </>
  );
}

type RateFormState = {
  scope: CommissionScope;
  categoryIds: string[];
  productIds: string[];
  bandCategoryId: string;
  bandId: string;
  bps: string;
  validFrom: string;
  noticeDays: string;
  label: string;
};

const todayIso = () => new Date().toISOString().slice(0, 10);

const emptyForm = (): RateFormState => ({
  scope: "category",
  categoryIds: [],
  productIds: [],
  bandCategoryId: CATEGORIES[0].id,
  bandId: CATEGORY_BANDS[0].id,
  bps: "",
  validFrom: todayIso(),
  noticeDays: "",
  label: "",
});

function targetsFor(form: RateFormState): { scopeId: string; scopeLabel: string }[] {
  if (form.scope === "platform") {
    return [{ scopeId: "platform", scopeLabel: "Platform default" }];
  }
  if (form.scope === "category") {
    return form.categoryIds
      .map((id) => CATEGORIES.find((c) => c.id === id))
      .filter((c): c is (typeof CATEGORIES)[number] => c !== undefined)
      .map((c) => ({ scopeId: c.id, scopeLabel: c.label }));
  }
  if (form.scope === "product") {
    return form.productIds
      .map((id) => PRODUCTS.find((p) => p.id === id))
      .filter((p): p is (typeof PRODUCTS)[number] => p !== undefined)
      .map((p) => ({ scopeId: p.id, scopeLabel: p.label }));
  }
  const category = CATEGORIES.find((c) => c.id === form.bandCategoryId);
  const band = CATEGORY_BANDS.find((b) => b.id === form.bandId);
  if (!category || !band) return [];
  return [{ scopeId: band.id, scopeLabel: `${category.label} · ${band.label}` }];
}

function NewRateDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (targets: { scopeId: string; scopeLabel: string }[], form: RateFormState) => void;
}) {
  const t = useTranslations("adminFees");
  const [form, setForm] = useState<RateFormState>(emptyForm);
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [bad, setBad] = useState<Record<string, boolean>>({});

  const close = () => {
    onOpenChange(false);
    setForm(emptyForm());
    setStep("form");
    setBad({});
  };

  const targets = targetsFor(form);
  const bpsNum = Number(form.bps);
  const noticeNum = form.noticeDays.trim() === "" ? null : Number(form.noticeDays);

  const validate = (): Record<string, boolean> => ({
    bps: form.bps.trim() === "" || !Number.isInteger(bpsNum) || bpsNum < 0 || bpsNum > 5000,
    validFrom: !/^\d{4}-\d{2}-\d{2}$/.test(form.validFrom),
    notice:
      noticeNum !== null && (!Number.isInteger(noticeNum) || noticeNum < 0 || noticeNum > 365),
    targets: targets.length === 0,
  });

  return (
    <>
      <Dialog open={open && step === "form"} onOpenChange={(next) => !next && close()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("rates.newDialogTitle")}</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const problems = validate();
              setBad(problems);
              if (Object.values(problems).some(Boolean)) return;
              setStep("confirm");
            }}
          >
            <Field label={t("rates.scopeLabel")}>
              {(c) => (
                <select
                  {...c}
                  className={inputClassName}
                  value={form.scope}
                  onChange={(e) => setForm({ ...form, scope: e.target.value as CommissionScope })}
                >
                  {(["platform", "category", "category_band", "product"] as const).map((s) => (
                    <option key={s} value={s}>
                      {t(`rates.scopeKind.${s}`)}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            {form.scope === "category" ? (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t("rates.categoriesLabel")}</legend>
                <p className="text-sm text-muted-foreground">{t("rates.bulkHint")}</p>
                {CATEGORIES.map((c) => (
                  <label key={c.id} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.categoryIds.includes(c.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          categoryIds: e.target.checked
                            ? [...form.categoryIds, c.id]
                            : form.categoryIds.filter((id) => id !== c.id),
                        })
                      }
                    />
                    {c.label}
                  </label>
                ))}
                {bad.targets ? (
                  <p className="text-sm text-destructive">{t("rates.targetsRequired")}</p>
                ) : null}
              </fieldset>
            ) : null}

            {form.scope === "product" ? (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">{t("rates.productsLabel")}</legend>
                <p className="text-sm text-muted-foreground">{t("rates.bulkHint")}</p>
                {PRODUCTS.map((p) => (
                  <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.productIds.includes(p.id)}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          productIds: e.target.checked
                            ? [...form.productIds, p.id]
                            : form.productIds.filter((id) => id !== p.id),
                        })
                      }
                    />
                    {p.label}
                  </label>
                ))}
                {bad.targets ? (
                  <p className="text-sm text-destructive">{t("rates.targetsRequired")}</p>
                ) : null}
              </fieldset>
            ) : null}

            {form.scope === "category_band" ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label={t("rates.categoryLabel")}>
                  {(c) => (
                    <select
                      {...c}
                      className={inputClassName}
                      value={form.bandCategoryId}
                      onChange={(e) => setForm({ ...form, bandCategoryId: e.target.value })}
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <Field label={t("rates.bandLabel")}>
                  {(c) => (
                    <select
                      {...c}
                      className={inputClassName}
                      value={form.bandId}
                      onChange={(e) => setForm({ ...form, bandId: e.target.value })}
                    >
                      {CATEGORY_BANDS.map((band) => (
                        <option key={band.id} value={band.id}>
                          {band.label}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
            ) : null}

            <Field
              label={t("rates.bpsLabel")}
              hint={t("rates.bpsHint")}
              error={bad.bps ? t("rates.bpsInvalid") : undefined}
              required
            >
              {(c) => (
                <DigitsInput
                  {...c}
                  value={form.bps}
                  onValueChange={(v) => setForm({ ...form, bps: v })}
                  maxDigits={4}
                />
              )}
            </Field>

            <Field
              label={t("rates.validFromLabel")}
              hint={t("rates.validFromHint")}
              error={bad.validFrom ? t("rates.validFromInvalid") : undefined}
              required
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

            <Field
              label={t("rates.noticeDaysLabel")}
              hint={t("rates.noticeDaysHint")}
              error={bad.notice ? t("rates.noticeDaysInvalid") : undefined}
            >
              {(c) => (
                <DigitsInput
                  {...c}
                  value={form.noticeDays}
                  onValueChange={(v) => setForm({ ...form, noticeDays: v })}
                  maxDigits={3}
                />
              )}
            </Field>

            <Field label={t("rates.promoLabel")} hint={t("rates.promoHint")}>
              {(c) => (
                <Input
                  {...c}
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                />
              )}
            </Field>

            <DialogFooter>
              <Button type="submit">{t("rates.newContinue")}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={open && step === "confirm"}
        title={
          targets.length > 1
            ? t("rates.confirmBulkTitle", { count: targets.length })
            : t("rates.confirmTitle", { scope: targets[0]?.scopeLabel ?? "" })
        }
        description={t("rates.confirmBody", { percent: bpsToPercentLabel(bpsNum) })}
        onCancel={() => setStep("form")}
        onConfirm={() => {
          onCreate(targets, form);
          close();
        }}
      />
    </>
  );
}

function RatesTab({
  rates,
  onCreate,
}: {
  rates: CommissionRate[];
  onCreate: (targets: { scopeId: string; scopeLabel: string }[], form: RateFormState) => void;
}) {
  const t = useTranslations("adminFees");
  const [now] = useState(() => Date.now());
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const offset = (page - 1) * PAGE_SIZE;
  const pageItems = rates.slice(offset, offset + PAGE_SIZE);
  const hasPrev = page > 1;
  const hasNext = offset + pageItems.length < rates.length;

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button onClick={() => setDialogOpen(true)}>{t("rates.newButton")}</Button>
      </div>
      {rates.length === 0 ? (
        <EmptyState title={t("rates.empty")} hint={t("rates.emptyHint")} />
      ) : (
        <>
          <RateRows rates={pageItems} now={now} />
          <PaginationNav
            label={t("pager.label")}
            prev={{ href: "#", label: t("pager.previous") }}
            next={{ href: "#", label: t("pager.next") }}
            status={t("showing", { shown: offset + pageItems.length, total: rates.length })}
            renderLink={({ side, label, className }) =>
              side === "prev" ? (
                <button
                  type="button"
                  onClick={() => setPage((p) => p - 1)}
                  disabled={!hasPrev}
                  className={cn(className, "min-h-11 md:min-h-9", !hasPrev && "invisible")}
                >
                  {label}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPage((p) => p + 1)}
                  disabled={!hasNext}
                  className={cn(className, "min-h-11 md:min-h-9", !hasNext && "invisible")}
                >
                  {label}
                </button>
              )
            }
          />
        </>
      )}
      <NewRateDialog open={dialogOpen} onOpenChange={setDialogOpen} onCreate={onCreate} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Seller Rate Requests tab

const SAMPLE_ORDER_PAISE = 100_000; // ₹1,000, an illustrative order value for the impact preview only.

function ImpactPreview({ currentBps, proposedBps }: { currentBps: number; proposedBps: number }) {
  const t = useTranslations("adminFees");
  const before = commissionPaise(SAMPLE_ORDER_PAISE, currentBps);
  const after = commissionPaise(SAMPLE_ORDER_PAISE, proposedBps);
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      {t("requests.impact", {
        before: formatPaise(before, LOCALE),
        after: formatPaise(after, LOCALE),
      })}
    </p>
  );
}

function RequestRows({
  requests,
  onDecide,
}: {
  requests: CommissionRateRequest[];
  onDecide: (id: string, status: "approved" | "rejected", reason: string) => void;
}) {
  const t = useTranslations("adminFees");
  const [flow, setFlow] = useState<{ id: string; status: "approved" | "rejected" } | null>(null);
  const flowRequest = flow ? requests.find((r) => r.id === flow.id) : undefined;

  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("requests.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("requests.columns.scope")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("requests.columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("requests.columns.rate")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("requests.columns.status")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("requests.columns.actions")}
              </th>
            </tr>
          </thead>
          <tbody>
            {requests.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {r.scopeLabel}
                  <p className="text-sm font-normal text-muted-foreground">
                    {t(`rates.scopeKind.${r.scope}`)}
                  </p>
                </th>
                <td className="px-3 py-2">{r.sellerName}</td>
                <td className="px-3 py-2 tabular-nums">
                  <p>
                    {bpsToPercentLabel(r.currentBps)} → {bpsToPercentLabel(r.proposedBps)}
                  </p>
                  <ImpactPreview currentBps={r.currentBps} proposedBps={r.proposedBps} />
                </td>
                <td className="px-3 py-2">
                  <StatusChip
                    machine="commission_rate_request"
                    status={r.status}
                    label={t(`requests.status.${r.status}`)}
                  />
                  {r.note ? <p className="text-sm text-muted-foreground">{r.note}</p> : null}
                </td>
                <td className="px-3 py-2">
                  {r.status === "pending" ? (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFlow({ id: r.id, status: "approved" })}
                      >
                        {t("requests.approve")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFlow({ id: r.id, status: "rejected" })}
                      >
                        {t("requests.decline")}
                      </Button>
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {requests.map((r) => (
          <li key={r.id}>
            <Card className="space-y-1 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="font-medium">{r.scopeLabel}</p>
                <StatusChip
                  machine="commission_rate_request"
                  status={r.status}
                  label={t(`requests.status.${r.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">{r.sellerName}</p>
              <p className="text-sm tabular-nums">
                {bpsToPercentLabel(r.currentBps)} → {bpsToPercentLabel(r.proposedBps)}
              </p>
              <ImpactPreview currentBps={r.currentBps} proposedBps={r.proposedBps} />
              {r.status === "pending" ? (
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setFlow({ id: r.id, status: "approved" })}
                  >
                    {t("requests.approve")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setFlow({ id: r.id, status: "rejected" })}
                  >
                    {t("requests.decline")}
                  </Button>
                </div>
              ) : r.note ? (
                <p className="text-sm text-muted-foreground">{r.note}</p>
              ) : null}
            </Card>
          </li>
        ))}
      </ul>

      <ConfirmActionDialog
        open={flow !== null}
        title={
          flow?.status === "approved"
            ? t("requests.approveTitle", { scope: flowRequest?.scopeLabel ?? "" })
            : t("requests.declineTitle", { scope: flowRequest?.scopeLabel ?? "" })
        }
        onCancel={() => setFlow(null)}
        onConfirm={(reason) => {
          if (flow) onDecide(flow.id, flow.status, reason);
          setFlow(null);
        }}
      />
    </>
  );
}

function RequestsTab({
  requests,
  onDecide,
}: {
  requests: CommissionRateRequest[];
  onDecide: (id: string, status: "approved" | "rejected", reason: string) => void;
}) {
  const t = useTranslations("adminFees");
  if (requests.length === 0) {
    return <EmptyState title={t("requests.empty")} hint={t("requests.emptyHint")} />;
  }
  return <RequestRows requests={requests} onDecide={onDecide} />;
}

// ---------------------------------------------------------------------------------------------------------
// Fee Calculator tab

const DELIVERY_MODES = ["SELF", "HYPERLOCAL", "PICKUP", "COURIER"] as const;

function CalculatorTab({ rates }: { rates: CommissionRate[] }) {
  const t = useTranslations("adminFees");
  const [priceRupees, setPriceRupees] = useState("1000");
  const [rateSource, setRateSource] = useState<string>("custom");
  const [bps, setBps] = useState("100");
  const [mode, setMode] = useState<(typeof DELIVERY_MODES)[number]>("SELF");
  const [deliveryFeeRupees, setDeliveryFeeRupees] = useState("");
  const [isCod, setIsCod] = useState(false);
  const [codFeeRupees, setCodFeeRupees] = useState("");

  const sellingPaise = (Number(priceRupees) || 0) * 100;
  const deliveryPaise = (Number(deliveryFeeRupees) || 0) * 100;
  const codPaise = isCod ? (Number(codFeeRupees) || 0) * 100 : 0;
  const bpsNum = Number(bps) || 0;
  const commission = commissionPaise(sellingPaise, bpsNum);
  const gst = commissionPaise(commission, GST_ON_COMMISSION_BPS);
  const netPayout = Math.max(0, sellingPaise - commission - gst - deliveryPaise - codPaise);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="space-y-3 p-4">
        <Field label={t("calculator.priceLabel")}>
          {(c) => (
            <DigitsInput {...c} value={priceRupees} onValueChange={setPriceRupees} maxDigits={7} />
          )}
        </Field>

        <Field label={t("calculator.rateSourceLabel")}>
          {(c) => (
            <select
              {...c}
              className={inputClassName}
              value={rateSource}
              onChange={(e) => {
                const id = e.target.value;
                setRateSource(id);
                const found = rates.find((r) => r.id === id);
                if (found) setBps(String(found.rateBps));
              }}
            >
              <option value="custom">{t("calculator.customRate")}</option>
              {rates.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.scopeLabel} ({bpsToPercentLabel(r.rateBps)})
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label={t("calculator.bpsLabel")} hint={t("calculator.bpsHint")}>
          {(c) => <DigitsInput {...c} value={bps} onValueChange={setBps} maxDigits={4} />}
        </Field>

        <Field label={t("calculator.modeLabel")}>
          {(c) => (
            <select
              {...c}
              className={inputClassName}
              value={mode}
              onChange={(e) => setMode(e.target.value as (typeof DELIVERY_MODES)[number])}
            >
              {DELIVERY_MODES.map((m) => (
                <option key={m} value={m}>
                  {t(`calculator.mode.${m}`)}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label={t("calculator.deliveryFeeLabel")} hint={t("calculator.deliveryFeeHint")}>
          {(c) => (
            <DigitsInput
              {...c}
              value={deliveryFeeRupees}
              onValueChange={setDeliveryFeeRupees}
              maxDigits={5}
            />
          )}
        </Field>

        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={isCod} onChange={(e) => setIsCod(e.target.checked)} />
          {t("calculator.codLabel")}
        </label>

        {isCod ? (
          <Field label={t("calculator.codFeeLabel")}>
            {(c) => (
              <DigitsInput
                {...c}
                value={codFeeRupees}
                onValueChange={setCodFeeRupees}
                maxDigits={5}
              />
            )}
          </Field>
        ) : null}
      </Card>

      <Card className="space-y-3 p-4">
        <h3 className="text-sm font-semibold text-muted-foreground">
          {t("calculator.breakdownTitle")}
        </h3>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-2">
            <dt>{t("calculator.sellingPrice")}</dt>
            <dd className="tabular-nums">{formatPaise(sellingPaise, LOCALE)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>{t("calculator.commission", { percent: bpsToPercentLabel(bpsNum) })}</dt>
            <dd className="tabular-nums">− {formatPaise(commission, LOCALE)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>{t("calculator.gstOnCommission")}</dt>
            <dd className="tabular-nums">− {formatPaise(gst, LOCALE)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt>{t("calculator.deliveryFee")}</dt>
            <dd className="tabular-nums">− {formatPaise(deliveryPaise, LOCALE)}</dd>
          </div>
          {isCod ? (
            <div className="flex justify-between gap-2">
              <dt>{t("calculator.codFee")}</dt>
              <dd className="tabular-nums">− {formatPaise(codPaise, LOCALE)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-2 border-t border-border pt-2 text-base font-semibold">
            <dt>{t("calculator.netPayout")}</dt>
            <dd className="tabular-nums">{formatPaise(netPayout, LOCALE)}</dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">{t("calculator.verifyCaNote")}</p>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------
type Tab = "rates" | "requests" | "calculator";
const TABS: Tab[] = ["rates", "requests", "calculator"];

export function FeesView() {
  const t = useTranslations("adminFees");
  const [tab, setTab] = useState<Tab>("rates");
  const [rates, setRates] = useState<CommissionRate[]>(INITIAL_RATES);
  const [requests, setRequests] = useState<CommissionRateRequest[]>(INITIAL_REQUESTS);

  const createRate = (targets: { scopeId: string; scopeLabel: string }[], form: RateFormState) => {
    const bpsNum = Number(form.bps);
    const noticeNum = form.noticeDays.trim() === "" ? null : Number(form.noticeDays);
    const validFromIso = new Date(`${form.validFrom}T00:00:00.000Z`).toISOString();
    setRates((prev) => {
      const closed = prev.map((r) =>
        targets.some((tg) => tg.scopeId === r.scopeId) &&
        r.scope === form.scope &&
        (r.validTo === null || Date.parse(r.validTo) > Date.parse(validFromIso))
          ? { ...r, validTo: validFromIso }
          : r,
      );
      const created: CommissionRate[] = targets.map((tg, i) => ({
        id: `rate-new-${Date.now()}-${i}`,
        scope: form.scope,
        scopeId: tg.scopeId,
        scopeLabel: tg.scopeLabel,
        rateBps: bpsNum,
        label: form.label.trim() === "" ? null : form.label.trim(),
        validFrom: validFromIso,
        validTo: null,
        noticeDays: noticeNum,
        createdBy: "You (Admin)",
        approvedBy: "Pending second reviewer",
      }));
      return [...created, ...closed];
    });
  };

  const decideRequest = (id: string, status: "approved" | "rejected", reason: string) => {
    setRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? {
              ...r,
              status,
              decidedBy: "You (Admin)",
              decidedAt: new Date().toISOString(),
              note: reason,
            }
          : r,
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
              "min-h-11 rounded-full border px-4 text-sm font-medium",
              tab === k
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
          >
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      {tab === "rates" ? <RatesTab rates={rates} onCreate={createRate} /> : null}
      {tab === "requests" ? <RequestsTab requests={requests} onDecide={decideRequest} /> : null}
      {tab === "calculator" ? <CalculatorTab rates={rates} /> : null}
    </div>
  );
}
