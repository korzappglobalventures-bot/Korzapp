import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FilterPills,
  Input,
  Select,
  Skeleton,
  Textarea,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import type { Target } from "./api";
import { bpsToPercent, percentToBps, rupeesToPaise, startOfDayIst } from "./helpers";
import { usePermission, usePreview, useProposeChange, useRates } from "./hooks";
import { DeskQueryError } from "../shell/admin-page";
import {
  CategorySelect,
  FeeStatus,
  PanelHeading,
  ProductPicker,
  useDate,
  useErrorText,
  useTargetLabel,
} from "./parts";
import { scopes, type FeeProduct, type Preview, type Scope } from "./schema";

type Form = {
  scope: Scope;
  categoryId: string;
  product: FeeProduct | null;
  bandMin: string;
  bandMax: string;
  rate: string;
  from: string;
  reason: string;
};
const EMPTY: Form = {
  scope: "platform",
  categoryId: "",
  product: null,
  bandMin: "",
  bandMax: "",
  rate: "",
  from: "",
  reason: "",
};

/** The form as a server call, or the key of the first thing wrong with it. */
export function parseTarget(f: Form): { target: Target } | { error: string } {
  if (f.scope === "product" && !f.product) return { error: "productRequired" };
  if ((f.scope === "category" || f.scope === "category_band") && !f.categoryId)
    return { error: "categoryRequired" };
  let bandMin: number | null = null;
  let bandMax: number | null = null;
  if (f.scope === "category_band") {
    bandMin = rupeesToPaise(f.bandMin);
    if (bandMin === null) return { error: "bandMinInvalid" };
    if (f.bandMax.trim() !== "") {
      bandMax = rupeesToPaise(f.bandMax);
      if (bandMax === null) return { error: "bandMaxInvalid" };
      if (bandMax < bandMin) return { error: "bandOrder" };
    }
  }
  const bps = percentToBps(f.rate);
  if (bps === null) return { error: "rateInvalid" };
  if (f.from !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(f.from)) return { error: "dateInvalid" };
  return {
    target: {
      scope: f.scope,
      productId: f.scope === "product" ? (f.product?.id ?? null) : null,
      categoryId: f.scope === "category" || f.scope === "category_band" ? f.categoryId : null,
      bandMin,
      bandMax,
      bps,
      validFrom: f.from === "" ? null : startOfDayIst(f.from),
    },
  };
}

function PreviewBox({ preview }: { preview: Preview }) {
  const t = useTranslations("adminFees");
  return (
    <Alert variant="info">
      <p className="font-medium">{t("form.effectHeading")}</p>
      <p>{t("form.affected", { count: preview.affected })}</p>
      <p>
        {preview.rising === 0 && !preview.increase
          ? t("form.noneRise")
          : t("form.rising", { count: preview.rising })}
      </p>
      {preview.unknown ? <p>{t("form.unknown", { count: preview.unknown })}</p> : null}
      {preview.capped ? <p>{t("form.capped")}</p> : null}
      {preview.increase ? (
        <p>
          {preview.notice_days === null
            ? t("form.noticeNotSet")
            : t("form.noticeDays", { days: preview.notice_days })}
        </p>
      ) : null}
    </Alert>
  );
}

function ChangeDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const previewMut = usePreview();
  const propose = useProposeChange();
  const [f, setF] = useState<Form>(EMPTY);
  const [checked, setChecked] = useState<{ key: string; preview: Preview } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Form>) => {
    setF((prev) => ({ ...prev, ...patch }));
    setChecked(null);
  };
  const key = JSON.stringify([
    f.scope,
    f.categoryId,
    f.product?.id,
    f.bandMin,
    f.bandMax,
    f.rate,
    f.from,
  ]);

  const check = () => {
    setError(null);
    const parsed = parseTarget(f);
    if ("error" in parsed) return setError(parsed.error);
    previewMut.mutate(parsed.target, {
      onSuccess: (preview) => setChecked({ key, preview }),
      onError: (e) => setError(e.message),
    });
  };
  const send = () => {
    setError(null);
    const parsed = parseTarget(f);
    if ("error" in parsed) return setError(parsed.error);
    const reason = f.reason.trim();
    if (reason.length < 3 || reason.length > 500) return setError("reasonInvalid");
    propose.mutate(
      { ...parsed.target, reason },
      { onSuccess: onClose, onError: (e) => setError(e.message) },
    );
  };
  const formErrors = [
    "productRequired",
    "categoryRequired",
    "bandMinInvalid",
    "bandMaxInvalid",
    "bandOrder",
    "rateInvalid",
    "dateInvalid",
    "reasonInvalid",
  ];
  const ready = checked !== null && checked.key === key;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("form.title")}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) send();
            else check();
          }}
        >
          <Field label={t("form.scopeLabel")} required>
            {(c) => (
              <Select
                {...c}
                value={f.scope}
                onChange={(e) => set({ scope: e.target.value as Scope })}
              >
                {scopes.map((s) => (
                  <option key={s} value={s}>
                    {t(`scope.${s}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {f.scope === "category" || f.scope === "category_band" ? (
            <CategorySelect value={f.categoryId} onChange={(id) => set({ categoryId: id })} />
          ) : null}
          {f.scope === "product" ? (
            <ProductPicker picked={f.product} onPick={(p) => set({ product: p })} />
          ) : null}
          {f.scope === "category_band" ? (
            <div className="grid grid-cols-2 gap-2">
              <Field label={t("form.bandMinLabel")} hint={t("form.bandHint")} required>
                {(c) => (
                  <Input
                    {...c}
                    inputMode="decimal"
                    value={f.bandMin}
                    onChange={(e) => set({ bandMin: e.target.value })}
                  />
                )}
              </Field>
              <Field label={t("form.bandMaxLabel")} hint={t("form.bandMaxHint")}>
                {(c) => (
                  <Input
                    {...c}
                    inputMode="decimal"
                    value={f.bandMax}
                    onChange={(e) => set({ bandMax: e.target.value })}
                  />
                )}
              </Field>
            </div>
          ) : null}
          <Field label={t("form.rateLabel")} hint={t("form.rateHint")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={f.rate}
                onChange={(e) => set({ rate: e.target.value })}
              />
            )}
          </Field>
          <Field label={t("form.fromLabel")} hint={t("form.fromHint")}>
            {(c) => (
              <Input
                {...c}
                type="date"
                value={f.from}
                onChange={(e) => set({ from: e.target.value })}
              />
            )}
          </Field>
          {ready && checked ? <PreviewBox preview={checked.preview} /> : null}
          {ready ? (
            <Field label={t("form.reasonLabel")} hint={t("form.reasonHint")} required>
              {(c) => (
                <Textarea
                  {...c}
                  value={f.reason}
                  onChange={(e) => setF({ ...f, reason: e.target.value })}
                />
              )}
            </Field>
          ) : null}
          {error ? (
            <Alert variant="error">
              {formErrors.includes(error) ? t(`form.${error}` as never) : errorText(error)}
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            {ready ? (
              <Button type="submit" disabled={propose.isPending}>
                {t("form.send")}
              </Button>
            ) : (
              <Button type="submit" disabled={previewMut.isPending}>
                {t("form.check")}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RatesTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const date = useDate();
  const targetLabel = useTargetLabel();
  const canEdit = usePermission("fees.edit");
  const [status, setStatus] = useState("current");
  const [scope, setScope] = useState("");
  const [creating, setCreating] = useState(false);
  const rates = useRates(status, scope || null);
  const items = rates.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="fees-rates" className="space-y-3">
      <PanelHeading id="fees-rates" focus={focus}>
        {t("rates.heading")}
      </PanelHeading>
      <FilterPills
        label={t("rates.statusLabel")}
        options={(["current", "scheduled", "expired", "all"] as const).map((v) => ({
          value: v,
          label: t(`rates.statusOption.${v}`),
        }))}
        value={status}
        onValueChange={setStatus}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label={t("rates.scopeLabel")} className="w-full max-w-xs">
          {(c) => (
            <Select {...c} value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="">{t("rates.scopeAll")}</option>
              {scopes.map((s) => (
                <option key={s} value={s}>
                  {t(`scope.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {canEdit.data ? <Button onClick={() => setCreating(true)}>{t("rates.new")}</Button> : null}
      </div>
      {rates.isPending ? <Skeleton className="h-48 w-full" /> : null}
      {rates.isError && !rates.data ? (
        <DeskQueryError
          error={rates.error}
          title={t("loadFailed.rates")}
          onRetry={() => void rates.refetch()}
        />
      ) : null}
      {rates.data && items.length === 0 ? (
        <EmptyState
          title={t("rates.empty")}
          hint={t("rates.emptyHint")}
          secondaryAction={
            status !== "current" || scope !== "" ? (
              <Button
                variant="outline"
                onClick={() => {
                  setStatus("current");
                  setScope("");
                }}
              >
                {t("rates.clearFilters")}
              </Button>
            ) : undefined
          }
        />
      ) : null}
      {items.length > 0 ? (
        <Card
          // A table wider than a tablet scrolls sideways: the scroller is a named, focusable region (keyboard scroll).
          className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          role="region"
          aria-label={t("rates.tableLabel")}
          tabIndex={0}
        >
          <table className="w-full text-sm">
            <caption className="sr-only">{t("rates.tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-start text-muted-foreground">
                {(["scope", "rate", "from", "to", "status", "reason", "madeBy"] as const).map(
                  (c) => (
                    <th key={c} scope="col" className="px-3 py-2 text-start font-medium">
                      {t(`rates.columns.${c}`)}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-start font-medium">
                    <span className="block text-xs text-muted-foreground">
                      {t(`scope.${r.scope}`)}
                    </span>
                    {targetLabel(r)}
                  </th>
                  <td className="px-3 py-2 tabular-nums">{bpsToPercent(r.rate_bps)}</td>
                  <td className="px-3 py-2">{date(r.valid_from)}</td>
                  <td className="px-3 py-2">
                    {r.valid_to ? date(r.valid_to) : t("rates.openEnded")}
                  </td>
                  <td className="px-3 py-2">
                    <FeeStatus machine="commission_rate" status={r.status} />
                  </td>
                  <td className="px-3 py-2">{r.reason ?? "—"}</td>
                  <td className="px-3 py-2">{t(`madeBy.${r.made_by}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {rates.hasNextPage ? (
        <div className="flex flex-col items-center gap-2">
          {rates.isFetchNextPageError ? <Alert variant="error">{t("loadMoreFailed")}</Alert> : null}
          <Button
            variant="outline"
            loading={rates.isFetchingNextPage}
            onClick={() => void rates.fetchNextPage()}
          >
            {t("rates.loadMore")}
          </Button>
        </div>
      ) : null}
      {creating ? <ChangeDialog onClose={() => setCreating(false)} /> : null}
    </section>
  );
}
