import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  Checkbox,
  Field,
  FormMessage,
  Input,
  MoneyInput,
  Select,
  focusFirstInvalid,
} from "@korza/ui";
import { useSellerToast } from "../shell/seller-page";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { CommissionLine } from "./commission-line";
import { ProfitHelper } from "./profit-helper";
import { useFocusFirstField, useReturnFocus } from "./form-focus";
import type { ProductDetail, Sku } from "./detail-schema";
import { hashOf, mapProductError, type ProductErrorKey } from "./errors";
import { useSaveSku, useSetPrice, useSetStock } from "./hooks";
import {
  BARCODE_PATTERN,
  VARIANT_KEYS,
  VARIANT_VALUE_MAX,
  dimsInputsFrom,
  mergeVariant,
  parseDimsCm,
  variantInputsFrom,
  type VariantInputs,
} from "./sku-fields";

const STOCK_TYPES = ["ready", "one_of_a_kind", "made_to_order"] as const;
const FLAGS = ["fragile", "perishable", "liquid", "hazardous", "oversize"] as const;

/** A form's result next to its button (wave 1 T1): the server error, else the success line. Always rendered. */
function Result({ error, saved }: { error: ProductErrorKey | null; saved: string | null }) {
  const t = useTranslations("products");
  return (
    <FormMessage tone={error ? "error" : "success"}>
      {error ? t(`errors.${error}` as never) : saved}
    </FormMessage>
  );
}

type SkuFieldErrors = {
  code?: boolean;
  lead?: boolean;
  mrp?: boolean;
  weight?: boolean;
  dims?: boolean;
  barcode?: boolean;
};

/** Add a variant (sku = undefined) or edit one. The stock type and the MRP are fixed after creation: price changes go through the price form. */
function SkuForm({
  product,
  sku,
  onDone,
}: {
  product: ProductDetail;
  sku?: Sku;
  onDone: () => void;
}) {
  const t = useTranslations("products");
  const save = useSaveSku();
  const [formId] = useState(() => crypto.randomUUID());
  const [code, setCode] = useState(sku?.seller_sku ?? "");
  const [type, setType] = useState<string>(sku?.stock_type ?? "ready");
  const [lead, setLead] = useState(sku?.lead_time_days ? String(sku.lead_time_days) : "");
  const [mrpPaise, setMrpPaise] = useState<number | null>(null);
  const [weight, setWeight] = useState(sku?.weight_g ? String(sku.weight_g) : "");
  const [barcode, setBarcode] = useState(sku?.barcode ?? "");
  const [options, setOptions] = useState<VariantInputs>(() => variantInputsFrom(sku?.variant));
  const [dims, setDims] = useState<[string, string, string]>(() => dimsInputsFrom(sku?.dims_mm));
  const [flags, setFlags] = useState<string[]>(sku?.handling_flags ?? []);
  const [active, setActive] = useState(sku?.active ?? true);
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [bad, setBad] = useState<SkuFieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const { toast } = useSellerToast();
  useFocusFirstField(formRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const leadDays = lead.trim() === "" ? null : Number(lead);
    const weightG = weight.trim() === "" ? null : Number(weight);
    const next: SkuFieldErrors = {};
    if (!/^[A-Za-z0-9._ -]{1,40}$/.test(code.trim())) next.code = true;
    if (!sku && (mrpPaise === null || mrpPaise < 1)) next.mrp = true;
    if (
      type === "made_to_order" &&
      (leadDays === null || !Number.isInteger(leadDays) || leadDays < 1 || leadDays > 21)
    )
      next.lead = true;
    if (weightG !== null && (!Number.isInteger(weightG) || weightG < 1)) next.weight = true;
    if (barcode.trim() !== "" && !BARCODE_PATTERN.test(barcode.trim())) next.barcode = true;
    const parsedDims = parseDimsCm(dims[0], dims[1], dims[2]);
    if (!parsedDims.ok) next.dims = true;
    setBad(next);
    if (Object.keys(next).length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const payload: Record<string, unknown> = {
      seller_sku: code.trim(),
      lead_time_days: type === "made_to_order" ? leadDays : null,
      weight_g: weightG,
      barcode: barcode.trim() === "" ? null : barcode.trim(),
      variant: mergeVariant(sku?.variant, options),
      dims_mm: parsedDims.ok ? parsedDims.mm : null,
      handling_flags: flags,
      active,
    };
    if (!sku) {
      payload.stock_type = type;
      payload.mrp_paise = mrpPaise;
    }
    try {
      await save.mutateAsync({
        productId: product.product_id,
        skuId: sku?.sku_id ?? null,
        expectedVersion: sku?.version ?? null,
        sku: payload,
        idempotencyKey: `${formId}-${sku?.version ?? 0}-${hashOf(payload)}`,
      });
      toast({ message: t("sku.saved"), tone: "success" });
      onDone();
    } catch (err) {
      setError(mapProductError(err));
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      noValidate
      className="space-y-3 rounded-md border border-border p-3"
    >
      <Field label={t("sku.code")} required error={bad.code ? t("sku.errors.code") : undefined}>
        {(control) => (
          <Input size="lg" {...control} value={code} onChange={(e) => setCode(e.target.value)} />
        )}
      </Field>
      <Field
        label={t("sku.barcode")}
        hint={t("sku.barcodeHint")}
        optionalLabel={t("sku.optional")}
        error={bad.barcode ? t("sku.errors.barcode") : undefined}
      >
        {(control) => (
          <Input
            size="lg"
            className="w-64"
            inputMode="numeric"
            maxLength={14}
            {...control}
            value={barcode}
            onChange={(e) => setBarcode(e.target.value)}
          />
        )}
      </Field>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t("sku.options")}</legend>
        <p className="text-sm text-muted-foreground">{t("sku.optionsHint")}</p>
        {VARIANT_KEYS.map((key) => (
          <Field
            key={key}
            label={t(`sku.option.${key}` as never)}
            optionalLabel={t("sku.optional")}
          >
            {(control) => (
              <Input
                size="lg"
                maxLength={VARIANT_VALUE_MAX}
                {...control}
                value={options[key]}
                onChange={(e) => setOptions((o) => ({ ...o, [key]: e.target.value }))}
              />
            )}
          </Field>
        ))}
      </fieldset>
      {!sku ? (
        <Field label={t("sku.type")} required>
          {(control) => (
            <Select size="lg" {...control} value={type} onChange={(e) => setType(e.target.value)}>
              {STOCK_TYPES.map((s) => (
                <option key={s} value={s}>
                  {t(`sku.types.${s}` as never)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      {type === "made_to_order" ? (
        <Field
          label={t("sku.leadTime")}
          required
          error={bad.lead ? t("sku.errors.lead") : undefined}
        >
          {(control) => (
            <Input
              size="lg"
              className="w-32"
              inputMode="numeric"
              {...control}
              value={lead}
              onChange={(e) => setLead(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {!sku ? (
        <Field label={t("sku.mrp")} required error={bad.mrp ? t("sku.errors.mrp") : undefined}>
          {(control) => (
            <MoneyInput
              size="lg"
              {...control}
              valuePaise={mrpPaise}
              onValuePaiseChange={setMrpPaise}
            />
          )}
        </Field>
      ) : null}
      {!sku ? <CommissionLine productId={product.product_id} pricePaise={mrpPaise} /> : null}
      <Field
        label={t("sku.weight")}
        optionalLabel={t("sku.optional")}
        error={bad.weight ? t("sku.errors.weight") : undefined}
      >
        {(control) => (
          <Input
            size="lg"
            className="w-40"
            inputMode="numeric"
            {...control}
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("sku.dims")}
        hint={t("sku.dimsHint")}
        optionalLabel={t("sku.optional")}
        error={bad.dims ? t("sku.errors.dims") : undefined}
      >
        {(control) => (
          <div className="flex flex-wrap gap-2">
            {(["length", "width", "height"] as const).map((side, i) => (
              <Input
                key={side}
                size="lg"
                className="w-28"
                inputMode="decimal"
                placeholder={t(`sku.dim.${side}` as never)}
                aria-label={t(`sku.dim.${side}` as never)}
                {...(i === 0 ? control : { "aria-invalid": bad.dims ? true : undefined })}
                value={dims[i] ?? ""}
                onChange={(e) =>
                  setDims((d) => {
                    const next: [string, string, string] = [d[0], d[1], d[2]];
                    next[i] = e.target.value;
                    return next;
                  })
                }
              />
            ))}
          </div>
        )}
      </Field>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("sku.flags")}</legend>
        {FLAGS.map((f) => (
          <Checkbox
            key={f}
            label={t(`sku.flag.${f}` as never)}
            checked={flags.includes(f)}
            onChange={(e) =>
              setFlags(e.target.checked ? [...flags, f] : flags.filter((x) => x !== f))
            }
          />
        ))}
      </fieldset>
      <Checkbox
        label={t("sku.active")}
        checked={active}
        onChange={(e) => setActive(e.target.checked)}
      />
      <Result error={error} saved={null} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="lg" variant="outline" disabled={save.isPending}>
          {save.isPending ? t("sku.saving") : t("sku.save")}
        </Button>
        <Button type="button" size="lg" variant="ghost" onClick={onDone}>
          {t("sku.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Price and stock for one variant. Allowed in every status except archived. */
function PriceStock({
  sku,
  productId,
  archived,
}: {
  sku: Sku;
  productId: string;
  archived: boolean;
}) {
  const t = useTranslations("products");
  const setPrice = useSetPrice();
  const setStock = useSetStock();
  const [priceId] = useState(() => crypto.randomUUID());
  const [stockId] = useState(() => crypto.randomUUID());
  const [selling, setSelling] = useState<number | null>(sku.selling_paise ?? null);
  const [mrp, setMrp] = useState<number | null>(sku.mrp_paise);
  const [qty, setQty] = useState(sku.stock ? String(sku.stock.on_hand) : "");
  const [threshold, setThreshold] = useState(
    sku.stock?.low_stock_threshold != null ? String(sku.stock.low_stock_threshold) : "",
  );
  // Price and stock each have their own errors and result, next to their own button (wave 1 T1).
  const [priceError, setPriceError] = useState<ProductErrorKey | null>(null);
  const [stockError, setStockError] = useState<ProductErrorKey | null>(null);
  const [priceBad, setPriceBad] = useState<{ selling?: string; mrp?: string }>({});
  const [stockBad, setStockBad] = useState<{ qty?: boolean; threshold?: boolean }>({});
  const [priceSaved, setPriceSaved] = useState(false);
  const [stockSaved, setStockSaved] = useState(false);
  const priceRef = useRef<HTMLFormElement>(null);
  const stockRef = useRef<HTMLFormElement>(null);

  const savePrice = async (e: FormEvent) => {
    e.preventDefault();
    setPriceError(null);
    setPriceSaved(false);
    const next: { selling?: string; mrp?: string } = {};
    if (selling === null || selling < 1) next.selling = t("money.errors.selling");
    if (mrp === null || mrp < 1) next.mrp = t("money.errors.mrp");
    if (!next.selling && !next.mrp && selling! > mrp!) next.selling = t("money.errors.aboveMrp");
    setPriceBad(next);
    if (next.selling || next.mrp) {
      requestAnimationFrame(() => focusFirstInvalid(priceRef.current));
      return;
    }
    try {
      await setPrice.mutateAsync({
        skuId: sku.sku_id,
        sellingPaise: selling!,
        mrpPaise: mrp!,
        idempotencyKey: `${priceId}-${selling}-${mrp}`,
      });
      setPriceSaved(true);
    } catch (err) {
      setPriceError(mapProductError(err));
    }
  };
  const saveStock = async (e: FormEvent) => {
    e.preventDefault();
    setStockError(null);
    setStockSaved(false);
    const q = qty.trim() === "" ? NaN : Number(qty);
    const th = threshold.trim() === "" ? null : Number(threshold);
    const next = {
      ...(!Number.isInteger(q) || q < 0 ? { qty: true } : {}),
      ...(th !== null && (!Number.isInteger(th) || th < 0) ? { threshold: true } : {}),
    };
    setStockBad(next);
    if (next.qty || next.threshold) {
      requestAnimationFrame(() => focusFirstInvalid(stockRef.current));
      return;
    }
    try {
      await setStock.mutateAsync({
        skuId: sku.sku_id,
        onHand: q,
        threshold: th,
        idempotencyKey: `${stockId}-${q}-${th}`,
      });
      setStockSaved(true);
    } catch (err) {
      setStockError(mapProductError(err));
    }
  };

  if (archived) return null;
  return (
    <div className="space-y-3">
      <form
        ref={priceRef}
        onSubmit={(e) => void savePrice(e)}
        noValidate
        className="grid grid-cols-2 gap-2"
      >
        <Field label={t("money.selling")} error={priceBad.selling}>
          {(control) => (
            <MoneyInput
              size="lg"
              {...control}
              valuePaise={selling}
              onValuePaiseChange={(v) => {
                setSelling(v);
                setPriceSaved(false);
              }}
            />
          )}
        </Field>
        <Field label={t("money.mrpLabel")} error={priceBad.mrp}>
          {(control) => (
            <MoneyInput
              size="lg"
              {...control}
              valuePaise={mrp}
              onValuePaiseChange={(v) => {
                setMrp(v);
                setPriceSaved(false);
              }}
            />
          )}
        </Field>
        <div className="col-span-2">
          <CommissionLine productId={productId} pricePaise={selling} />
        </div>
        <div className="col-span-2 space-y-2">
          <Result error={priceError} saved={priceSaved ? t("money.saved") : null} />
          <Button type="submit" variant="outline" className="w-full" loading={setPrice.isPending}>
            {setPrice.isPending ? t("money.saving") : t("money.savePrice")}
          </Button>
        </div>
      </form>
      <ProfitHelper productId={productId} skuId={sku.sku_id} sellingPaise={selling} />
      {sku.stock_type === "made_to_order" ? (
        <p className="text-sm text-muted-foreground">{t("stockForm.madeToOrder")}</p>
      ) : (
        <form
          ref={stockRef}
          onSubmit={(e) => void saveStock(e)}
          noValidate
          className="grid grid-cols-2 gap-2"
        >
          <Field
            label={t("stockForm.onHand")}
            error={stockBad.qty ? t("stockForm.errors.qty") : undefined}
          >
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                {...control}
                value={qty}
                onChange={(e) => {
                  setQty(e.target.value);
                  setStockSaved(false);
                }}
              />
            )}
          </Field>
          <Field
            label={t("stockForm.threshold")}
            error={stockBad.threshold ? t("stockForm.errors.threshold") : undefined}
          >
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                {...control}
                value={threshold}
                onChange={(e) => {
                  setThreshold(e.target.value);
                  setStockSaved(false);
                }}
              />
            )}
          </Field>
          <div className="col-span-2 space-y-2">
            <Result error={stockError} saved={stockSaved ? t("stockForm.saved") : null} />
            <Button type="submit" variant="outline" className="w-full" loading={setStock.isPending}>
              {setStock.isPending ? t("stockForm.saving") : t("stockForm.save")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function SkuSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const opened = useReturnFocus(editing);
  const open = (key: string) => {
    opened(`sku:${key}`);
    setEditing(key);
  };
  const archived = product.status === "archived";
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("sku.title")}</h2>
      {product.skus.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("sku.empty")}</p>
      ) : null}
      <ul className="space-y-4">
        {product.skus.map((s) => (
          <li key={s.sku_id} className="space-y-3 border-b border-border pb-4 last:border-0">
            {/* Edit stays pinned to the right whatever the length of the text (products-21). */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium break-words">
                  {s.seller_sku}
                  {!s.active ? (
                    <span className="ml-2 text-sm text-muted-foreground">
                      ({t("sku.inactive")})
                    </span>
                  ) : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t(`sku.types.${s.stock_type}` as never)} ·{" "}
                  {s.selling_paise
                    ? t("money.currentPrice", { amount: formatPaise(s.selling_paise, locale) })
                    : t("money.noPrice")}
                  {s.stock
                    ? ` · ${t("stockForm.current", { onHand: s.stock.on_hand, available: s.stock.available })}`
                    : ""}
                </p>
              </div>
              {product.can_edit && editing !== s.sku_id ? (
                <Button
                  variant="outline"
                  data-opener={`sku:${s.sku_id}`}
                  onClick={() => open(s.sku_id)}
                  aria-label={`${t("sku.edit")} ${s.seller_sku}`}
                >
                  {t("sku.edit")}
                </Button>
              ) : null}
            </div>
            {editing === s.sku_id ? (
              <SkuForm product={product} sku={s} onDone={() => setEditing(null)} />
            ) : null}
            {/* While the variant is being edited, its price and stock forms wait below the editor's own buttons. */}
            {editing !== s.sku_id ? (
              <PriceStock sku={s} productId={product.product_id} archived={archived} />
            ) : null}
          </li>
        ))}
      </ul>
      {product.can_edit ? (
        editing === "new" ? (
          <SkuForm product={product} onDone={() => setEditing(null)} />
        ) : (
          <Button variant="outline" size="lg" data-opener="sku:new" onClick={() => open("new")}>
            {t("sku.add")}
          </Button>
        )
      ) : null}
    </Card>
  );
}
