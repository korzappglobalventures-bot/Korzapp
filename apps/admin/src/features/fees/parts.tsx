import { formatPaise } from "@korza/shared";
import { Field, Input, inputClassName } from "@korza/ui";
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
  const locale = useLocale();
  return (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", {
          dateStyle: "medium",
          timeZone: "Asia/Kolkata",
        })
      : "—";
}

export function useMoney() {
  const locale = useLocale();
  return (paise: number) => formatPaise(paise, locale === "hi" ? "hi" : "en");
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

/** Moves keyboard focus to the panel heading when a person switches tab (not on first load). */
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
        <select
          {...c}
          className={inputClassName}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">{t("form.categoryPlaceholder")}</option>
          {(cats.data ?? []).map((k) => (
            <option key={k.id} value={k.id}>
              {k.path ?? k.name}
            </option>
          ))}
        </select>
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
