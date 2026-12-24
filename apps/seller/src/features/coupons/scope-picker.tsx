import { Button, Checkbox, Input, RadioGroup, Spinner, X } from "@korza/ui";
import { useQueries } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { useTranslations } from "use-intl";
import { fetchProduct } from "../products/api";
import { useCategories, useSellerProducts } from "../products/hooks";
import { SCOPE_MAX, type FormValues } from "./model";

type Scope = Pick<FormValues, "scope" | "categoryIds" | "productIds">;

const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

/**
 * Where a shop coupon applies (MISSING.md item 9): the whole shop, or only some categories and some of the shop's own
 * products (api.seller_coupon_save takes both lists, at most 50 each; the server checks every id). Categories are a
 * filterable list of checkboxes; products are found by name, and each chosen one stays as a removable chip.
 */
export function ScopePicker({
  value,
  onChange,
  error,
}: {
  value: Scope;
  onChange: (next: Partial<Scope>) => void;
  error?: string | undefined;
}) {
  const t = useTranslations("sellerCoupons");
  return (
    <div className="space-y-4">
      <RadioGroup
        error={error}
        legend={t("scope.legend")}
        name="coupon-scope"
        value={value.scope}
        onValueChange={(v) => onChange({ scope: v as Scope["scope"] })}
        options={[
          { value: "all", label: t("scope.all") },
          { value: "some", label: t("scope.some"), hint: t("scope.someHint", { max: SCOPE_MAX }) },
        ]}
      />
      {value.scope === "some" ? (
        <div className="space-y-5">
          <CategoryList
            chosen={value.categoryIds}
            onToggle={(id) => onChange({ categoryIds: toggle(value.categoryIds, id) })}
          />
          <ProductFinder
            chosen={value.productIds}
            onToggle={(id) => onChange({ productIds: toggle(value.productIds, id) })}
          />
        </div>
      ) : null}
    </div>
  );
}

function CategoryList({ chosen, onToggle }: { chosen: string[]; onToggle: (id: string) => void }) {
  const t = useTranslations("sellerCoupons");
  const q = useCategories();
  const [filter, setFilter] = useState("");
  const filterId = useId();
  const shown = useMemo(() => {
    const words = filter.trim().toLowerCase();
    const all = q.data ?? [];
    return words ? all.filter((c) => c.name.toLowerCase().includes(words)) : all;
  }, [q.data, filter]);
  const full = chosen.length >= SCOPE_MAX;

  return (
    <fieldset className="space-y-2">
      <legend className="text-base font-medium">
        {t("scope.categories", { count: chosen.length })}
      </legend>
      {q.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          {t("scope.loading")}
        </p>
      ) : q.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("scope.categoriesError")}
          </p>
          <Button type="button" variant="outline" size="lg" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <>
          <label htmlFor={filterId} className="sr-only">
            {t("scope.filterCategories")}
          </label>
          <Input
            id={filterId}
            size="lg"
            type="search"
            placeholder={t("scope.filterCategories")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
            {shown.length === 0 ? (
              <p className="p-2 text-sm text-muted-foreground">{t("scope.noCategoryMatch")}</p>
            ) : (
              shown.map((c) => (
                <Checkbox
                  key={c.id}
                  label={c.name}
                  checked={chosen.includes(c.id)}
                  disabled={full && !chosen.includes(c.id)}
                  onChange={() => onToggle(c.id)}
                  className={c.depth > 0 ? "ps-6" : undefined}
                />
              ))
            )}
          </div>
          {full ? <p className="text-sm">{t("scope.full", { max: SCOPE_MAX })}</p> : null}
        </>
      )}
    </fieldset>
  );
}

function ProductFinder({ chosen, onToggle }: { chosen: string[]; onToggle: (id: string) => void }) {
  const t = useTranslations("sellerCoupons");
  const [query, setQuery] = useState("");
  const words = query.trim();
  const results = useSellerProducts(undefined, words || undefined);
  const searchId = useId();
  const found = results.data?.pages.flatMap((p) => p.items) ?? [];
  const known = new Map(found.map((p) => [p.product_id, p.title]));
  // A chosen product not in the current results (a saved coupon, or a changed search) is read on its own for its name.
  const missing = chosen.filter((id) => !known.has(id));
  const reads = useQueries({
    queries: missing.map((id) => ({
      queryKey: ["seller-product", id],
      queryFn: () => fetchProduct(id),
      retry: false,
      staleTime: 5 * 60_000,
    })),
  });
  missing.forEach((id, i) => {
    const title = reads[i]?.data?.title;
    if (title) known.set(id, title);
  });
  const full = chosen.length >= SCOPE_MAX;

  return (
    <fieldset className="space-y-2">
      <legend className="text-base font-medium">
        {t("scope.products", { count: chosen.length })}
      </legend>
      {chosen.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={t("scope.chosenProducts")}>
          {chosen.map((id) => {
            const name = known.get(id) ?? t("scope.productUnknown");
            return (
              <li key={id}>
                <span className="inline-flex min-h-12 items-center gap-1 rounded-full border border-border bg-secondary ps-3 text-sm">
                  {name}
                  <Button
                    type="button"
                    variant="ghost"
                    size="lg"
                    className="rounded-full px-3"
                    aria-label={t("scope.removeProduct", { name })}
                    onClick={() => onToggle(id)}
                  >
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <label htmlFor={searchId} className="text-sm font-medium">
        {t("scope.findProduct")}
      </label>
      <Input
        id={searchId}
        size="lg"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {results.isPending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          {t("scope.loading")}
        </p>
      ) : results.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("scope.productsError")}
          </p>
          <Button type="button" variant="outline" size="lg" onClick={() => void results.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : found.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("scope.noProductMatch")}</p>
      ) : (
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
          {found.map((p) => (
            <Checkbox
              key={p.product_id}
              label={p.title}
              checked={chosen.includes(p.product_id)}
              disabled={full && !chosen.includes(p.product_id)}
              onChange={() => onToggle(p.product_id)}
            />
          ))}
        </div>
      )}
      {full ? <p className="text-sm">{t("scope.full", { max: SCOPE_MAX })}</p> : null}
    </fieldset>
  );
}
