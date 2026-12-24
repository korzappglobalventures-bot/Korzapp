import {
  Button,
  ConfirmDialog,
  Field,
  FilterPills,
  Input,
  Select,
  StatusChip,
  Textarea,
  formatDate,
  formatMoney,
  humaniseCode,
} from "@korza/ui";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { errorKey } from "./helpers";
import { useFeeCategories, useProductSearch } from "./hooks";
import type { FeeProduct, Scope } from "./schema";

export function useErrorText() {
  const t = useTranslations("adminFees");
  return (message: string) => t(`error.${errorKey(message)}` as never);
}

export function useDate() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (iso: string | null) => (iso ? formatDate(iso, locale) || "—" : "—");
}

export function useMoney() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (paise: number) => formatMoney(paise, locale);
}

/** The band as words: "Rs 0 to Rs 500", "Rs 500 and above". */
export function useBandLabel() {
  const t = useTranslations("adminFees");
  const money = useMoney();
  return (min: number | null, max: number | null) =>
    max === null
      ? t("band.above", { min: money(min ?? 0) })
      : t("band.range", { min: money(min ?? 0), max: money(max) });
}

export function useTargetLabel() {
  const t = useTranslations("adminFees");
  const band = useBandLabel();
  return (r: {
    scope: Scope;
    scope_label: string | null;
    band_min_paise: number | null;
    band_max_paise: number | null;
  }) => {
    if (r.scope === "platform") return t("platformDefault");
    const name = r.scope_label ?? t("unknownTarget");
    return r.scope === "category_band"
      ? `${name} · ${band(r.band_min_paise, r.band_max_paise)}`
      : name;
  };
}

/**
 * The heading of a tab panel. `focus` moves keyboard focus to it; the desk passes false since the shared Tabs keep
 * focus on the tab strip (arrow keys move between tabs and must not lose focus to the panel).
 */
export function PanelHeading({
  id,
  children,
  focus,
}: {
  id: string;
  children: string;
  focus: boolean;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  return (
    <h2 id={id} ref={ref} tabIndex={-1} className="text-base font-semibold outline-none">
      {children}
    </h2>
  );
}

export function CategorySelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("adminFees");
  const cats = useFeeCategories();
  return (
    <Field label={t("form.categoryLabel")} required>
      {(c) => (
        <Select {...c} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{t("form.categoryPlaceholder")}</option>
          {(cats.data ?? []).map((k) => (
            <option key={k.id} value={k.id}>
              {k.path ?? k.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

export function ProductPicker({
  picked,
  onPick,
}: {
  picked: FeeProduct | null;
  onPick: (p: FeeProduct | null) => void;
}) {
  const t = useTranslations("adminFees");
  const [q, setQ] = useState("");
  const term = q.trim();
  const search = useProductSearch(term);
  return (
    <div className="space-y-2">
      <Field label={t("form.productSearchLabel")} hint={t("form.productSearchHint")} required>
        {(c) => <Input {...c} value={q} onChange={(e) => setQ(e.target.value)} />}
      </Field>
      {picked ? (
        <p className="text-sm">
          {t("form.productPicked", { title: picked.title })}{" "}
          <button
            type="button"
            className="min-h-11 px-2 text-primary underline"
            onClick={() => onPick(null)}
          >
            {t("form.productChange")}
          </button>
        </p>
      ) : null}
      {term.length >= 2 && !picked ? (
        search.data && search.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("form.productNone")}</p>
        ) : (
          <ul aria-label={t("form.productResults")} className="space-y-1">
            {(search.data ?? []).map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="min-h-11 w-full rounded-md border border-border px-3 text-start text-sm"
                  onClick={() => onPick(p)}
                >
                  {p.title}
                  {p.category_name ? ` · ${p.category_name}` : ""}
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

/**
 * Approve or reject a rate change, a seller request or a bulk change (wave 1 T2): the shared ConfirmDialog, a confirm
 * label that names the act, red for reject, and a reason box whose error sits under it. Reject needs 3 to 500
 * characters; approve takes an optional reason.
 */
export function DecisionConfirm({
  reject,
  title,
  description,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  reject: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (reason: string | null) => Promise<unknown>;
}) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel={t("cancel")}
      tone={reject ? "destructive" : "default"}
      error={error ? errorText(error) : null}
      onConfirm={async () => {
        setError(null);
        const text = reason.trim();
        if ((reject && text.length < 3) || text.length > 500) {
          setReasonError(t("reasonTooShort"));
          throw new Error("reason_required");
        }
        setReasonError(null);
        try {
          await onConfirm(text === "" ? null : text);
        } catch (e) {
          setError(e instanceof Error ? e.message : "unknown");
          throw e;
        }
      }}
    >
      <Field
        label={t("reasonLabel")}
        hint={t(reject ? "reasonHintRequired" : "reasonHintOptional")}
        error={reasonError}
        required={reject}
      >
        {(c) => (
          <Textarea
            {...c}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

/** A rate, proposal or request status as the shared chip; an unknown status in plain words. */
export function FeeStatus({
  machine,
  status,
}: {
  machine: "commission_rate" | "commission_rate_request";
  status: string;
}) {
  const t = useTranslations("adminFees");
  return (
    <StatusChip
      machine={machine}
      status={status}
      label={t.has(`status.${status}` as never) ? t(`status.${status}` as never) : undefined}
      fallbackLabel={humaniseCode(status)}
    />
  );
}

const REQUEST_STATUSES = ["pending", "approved", "rejected", "withdrawn", "all"] as const;

/** The status filter of the approvals, requests and bulk lists (FilterPills, wave 1 T6). */
export function StatusPills({
  value,
  onChange,
}: {
  value: string;
  onChange: (status: string) => void;
}) {
  const t = useTranslations("adminFees");
  return (
    <FilterPills
      label={t("approvals.statusLabel")}
      options={REQUEST_STATUSES.map((s) => ({ value: s, label: t(`approvals.statusOption.${s}`) }))}
      value={value}
      onValueChange={onChange}
    />
  );
}

/** Withdraw my own pending change: an outline trigger and a red confirmation that names the act. */
export function WithdrawButton({
  title,
  onConfirm,
}: {
  title: string;
  onConfirm: () => Promise<unknown>;
}) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      trigger={<Button variant="outline">{t("approvals.withdraw")}</Button>}
      title={title}
      confirmLabel={t("approvals.withdrawConfirm")}
      cancelLabel={t("approvals.keep")}
      tone="destructive"
      error={error ? errorText(error) : null}
      onOpenChange={(o) => (o ? setError(null) : undefined)}
      onConfirm={async () => {
        try {
          await onConfirm();
        } catch (e) {
          setError(e instanceof Error ? e.message : "unknown");
          throw e;
        }
      }}
    />
  );
}
