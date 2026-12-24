import { Alert, Button, Field, Input, Select, FormMessage } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import type { Brand } from "./detail-schema";
import { hashOf, mapProductError, type ProductErrorKey } from "./errors";
import { useCreateBrand, useSellerBrands } from "./hooks";

/** Normalises a typed brand name the way the server does: whitespace collapsed, trimmed. */
export const cleanBrandName = (v: string) => v.replace(/\s+/g, " ").trim();
export const brandNameValid = (v: string) => {
  const n = cleanBrandName(v);
  // eslint-disable-next-line no-control-regex -- control characters are refused on purpose
  return n.length >= 2 && n.length <= 60 && !/[\u0000-\u001f\u007f]/.test(n);
};

/** Optional brand for a product: pick from the list, or add one of your own. */
export function BrandPicker({
  sellerId,
  value,
  current,
  onChange,
}: {
  sellerId: string | undefined;
  value: string;
  /** The product's saved brand, kept in the list even if the list has not loaded or no longer holds it. */
  current: { id: string; name: string } | null;
  onChange: (brandId: string) => void;
}) {
  const t = useTranslations("products");
  const brands = useSellerBrands(sellerId);
  const create = useCreateBrand();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [badName, setBadName] = useState(false);
  const [formId] = useState(() => crypto.randomUUID());

  const list: Brand[] = brands.data ?? [];
  const known = list.some((b) => b.id === value);
  const add = async () => {
    setError(null);
    if (!brandNameValid(name)) {
      setBadName(true);
      return;
    }
    setBadName(false);
    if (!sellerId) return;
    const clean = cleanBrandName(name);
    try {
      const brand = await create.mutateAsync({
        sellerId,
        name: clean,
        idempotencyKey: `${formId}-${hashOf(clean)}`,
      });
      onChange(brand.id);
      setAdding(false);
      setName("");
    } catch (err) {
      setError(mapProductError(err));
    }
  };

  return (
    <div className="space-y-2">
      <Field label={t("form.brand")} hint={t("form.brandHint")} optionalLabel={t("form.optional")}>
        {(control) => (
          <Select
            size="lg"
            {...control}
            value={value}
            disabled={brands.isPending && Boolean(sellerId)}
            onChange={(e) => onChange(e.target.value)}
          >
            <option value="">{t("form.brandNone")}</option>
            {!known && current && value === current.id ? (
              <option value={current.id}>{current.name}</option>
            ) : null}
            {list.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.own ? ` ${t("form.brandYours")}` : ""}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {brands.isError ? <Alert variant="error">{t("form.brandLoadFailed")}</Alert> : null}
      {adding ? (
        <div className="space-y-2 rounded-md border border-border p-3">
          <Field
            label={t("form.brandNewLabel")}
            hint={t("form.brandNewHint")}
            required
            {...(badName ? { error: t("form.brandNameInvalid") } : {})}
          >
            {(control) => (
              <Input
                size="lg"
                maxLength={60}
                {...control}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={create.isPending}
              onClick={() => void add()}
            >
              {create.isPending ? t("form.brandAdding") : t("form.brandAdd")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setAdding(false);
                setError(null);
                setBadName(false);
              }}
            >
              {t("form.brandCancel")}
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" onClick={() => setAdding(true)}>
          {t("form.brandNew")}
        </Button>
      )}
    </div>
  );
}
