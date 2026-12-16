import { Alert, Button, Field, Input, inputClassName } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import type { ProductFields } from "./api";
import type { ProductDetail } from "./detail-schema";
import { hashOf, mapProductError, type ProductErrorKey } from "./errors";
import {
  useCategories,
  useCategoryAttributes,
  useCreateProduct,
  useSellerId,
  useUpdateProduct,
} from "./hooks";
import { AttributeFields } from "./attribute-fields";
import { BrandPicker } from "./brand-picker";
import {
  buildAttributes,
  rawFromStored,
  sameAttributes,
  unusedStoredCodes,
  validateAttributes,
  type AttributeErrors,
  type RawAttributes,
} from "./attributes";

/** Create ("/products/new") or edit (a draft, rejected or paused product) the product's own fields. */
export function ProductForm({ product }: { product?: ProductDetail }) {
  const t = useTranslations("products");
  const navigate = useNavigate();
  const categories = useCategories();
  const sellerId = useSellerId();
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const [formId] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(product?.title ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [categoryId, setCategoryId] = useState(product?.category.id ?? "");
  const [hsn, setHsn] = useState(product?.hsn_code ?? "");
  const [brandId, setBrandId] = useState(product?.brand?.id ?? "");
  const [maker, setMaker] = useState(product?.is_maker_made ?? false);
  const [origin, setOrigin] = useState(product?.origin_country ?? "IN");
  const [rawAttrs, setRawAttrs] = useState<RawAttributes>(() =>
    rawFromStored(product?.attributes ?? {}),
  );
  const [attrErrors, setAttrErrors] = useState<AttributeErrors>({});
  const attrQuery = useCategoryAttributes(categoryId);
  const attrDefs = attrQuery.data ?? [];
  const stored = product?.attributes ?? {};
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState(false);
  const busy = create.isPending || update.isPending;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const fe = {
      title: title.trim().length < 3 || title.trim().length > 200,
      category: !categoryId,
      hsn: !/^[0-9]{4,8}$/.test(hsn.trim()),
      origin: !/^[A-Z]{2}$/.test(origin.trim().toUpperCase()),
    };
    setFieldErrors(fe);
    const ae = attrQuery.isSuccess ? validateAttributes(attrDefs, rawAttrs) : {};
    setAttrErrors(ae);
    if (Object.values(fe).some(Boolean) || Object.keys(ae).length > 0) return;
    // Wait for the attribute list: saving before it loads could drop or skip required values.
    if (categoryId && !attrQuery.isSuccess) {
      setError("network");
      return;
    }
    const fields: ProductFields = {
      title: title.trim(),
      description: description.trim() || null,
      category_id: categoryId,
      hsn_code: hsn.trim(),
      is_maker_made: maker,
      origin_country: origin.trim().toUpperCase(),
      attributes: buildAttributes(stored, attrDefs, rawAttrs),
      ...(brandId ? { brand_id: brandId } : {}),
    };
    try {
      if (!product) {
        if (!sellerId.data) throw new Error("not_found");
        const created = await create.mutateAsync({
          sellerId: sellerId.data,
          fields,
          idempotencyKey: `${formId}-${hashOf(fields)}`,
        });
        await navigate({ to: "/products/$productId", params: { productId: created.product_id } });
      } else {
        const patch: Partial<ProductFields> = {};
        if (fields.title !== product.title) patch.title = fields.title;
        if (fields.description !== product.description) patch.description = fields.description;
        if (fields.category_id !== product.category.id) patch.category_id = fields.category_id;
        if (fields.hsn_code !== product.hsn_code) patch.hsn_code = fields.hsn_code;
        if (fields.is_maker_made !== product.is_maker_made)
          patch.is_maker_made = fields.is_maker_made;
        if (fields.origin_country !== product.origin_country)
          patch.origin_country = fields.origin_country;
        if (brandId !== (product.brand?.id ?? "")) patch.brand_id = brandId || null;
        if (!sameAttributes(fields.attributes ?? {}, stored))
          patch.attributes = fields.attributes ?? {};
        if (Object.keys(patch).length === 0) {
          setSaved(true);
          return;
        }
        await update.mutateAsync({
          productId: product.product_id,
          expectedVersion: product.version,
          patch,
          idempotencyKey: `${formId}-${product.version}-${hashOf(patch)}`,
        });
        setSaved(true);
      }
    } catch (err) {
      setError(mapProductError(err));
    }
  };

  const required = t("errors.invalid");
  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {saved ? <Alert variant="success">{t("form.saved")}</Alert> : null}
      <Field
        label={t("form.name")}
        hint={t("form.nameHint")}
        required
        {...(fieldErrors.title ? { error: required } : {})}
      >
        {(control) => (
          <Input size="lg" {...control} value={title} onChange={(e) => setTitle(e.target.value)} />
        )}
      </Field>
      <Field
        label={t("form.category")}
        required
        {...(fieldErrors.category ? { error: required } : {})}
      >
        {(control) => (
          <select
            className={`${inputClassName} h-12`}
            {...control}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">{t("form.categoryPlaceholder")}</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {"— ".repeat(Math.max(0, c.depth - 1))}
                {c.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <AttributeFields
        defs={attrDefs}
        loading={attrQuery.isPending && categoryId !== ""}
        failed={attrQuery.isError}
        raw={rawAttrs}
        errors={attrErrors}
        onChange={(code, value) => setRawAttrs((r) => ({ ...r, [code]: value }))}
        keptCount={attrQuery.isSuccess ? unusedStoredCodes(stored, attrDefs).length : 0}
      />
      <BrandPicker
        sellerId={product ? product.seller_id : sellerId.data}
        value={brandId}
        current={product?.brand ? { id: product.brand.id, name: product.brand.name } : null}
        onChange={setBrandId}
      />
      <Field label={t("form.description")}>
        {(control) => (
          <textarea
            className="min-h-24 w-full rounded-md border border-border bg-background p-2 text-sm"
            maxLength={5000}
            {...control}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("form.hsn")}
        hint={t("form.hsnHint")}
        required
        {...(fieldErrors.hsn ? { error: required } : {})}
      >
        {(control) => (
          <Input
            size="lg"
            inputMode="numeric"
            {...control}
            value={hsn}
            onChange={(e) => setHsn(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("form.origin")} {...(fieldErrors.origin ? { error: required } : {})}>
        {(control) => (
          <Input
            size="lg"
            maxLength={2}
            {...control}
            value={origin}
            onChange={(e) => setOrigin(e.target.value)}
          />
        )}
      </Field>
      <label className="flex min-h-12 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5"
          checked={maker}
          onChange={(e) => setMaker(e.target.checked)}
        />
        <span>{t("form.maker")}</span>
      </label>
      <Button
        type="submit"
        size="lg"
        className="w-full"
        disabled={busy || (!product && !sellerId.data)}
      >
        {product
          ? busy
            ? t("form.saving")
            : t("form.save")
          : busy
            ? t("form.creating")
            : t("form.create")}
      </Button>
    </form>
  );
}
