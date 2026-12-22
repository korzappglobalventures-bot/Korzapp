import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, Field, Input, inputClassName } from "@korza/ui";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { CommissionLine } from "./commission-line";
import { useFocusFirstField, useReturnFocus } from "./form-focus";
import type { ProductDetail, Sku } from "./detail-schema";
import {
  hashOf,
  mapProductError,
  paiseToRupees,
  rupeesToPaise,
  type ProductErrorKey,
} from "./errors";
import { useSaveSku, useSetPrice, useSetStock } from "./hooks";

const STOCK_TYPES = ["ready", "one_of_a_kind", "made_to_order"] as const;
const FLAGS = ["fragile", "perishable", "liquid", "hazardous", "oversize"] as const;

function Err({ error }: { error: ProductErrorKey | null }) {
  const t = useTranslations("products");
  return error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null;
}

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
  const [mrp, setMrp] = useState("");
  const [weight, setWeight] = useState(sku?.weight_g ? String(sku.weight_g) : "");
  const [flags, setFlags] = useState<string[]>(sku?.handling_flags ?? []);
  const [active, setActive] = useState(sku?.active ?? true);
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [bad, setBad] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstField(formRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const mrpPaise = rupeesToPaise(mrp);
    const leadDays = lead.trim() === "" ? null : Number(lead);
    const weightG = weight.trim() === "" ? null : Number(weight);
    const invalid =
      !/^[A-Za-z0-9._ -]{1,40}$/.test(code.trim()) ||
      (!sku && (mrpPaise === null || mrpPaise < 1)) ||
      (type === "made_to_order" &&
        (leadDays === null || !Number.isInteger(leadDays) || leadDays < 1 || leadDays > 21)) ||
      (weightG !== null && (!Number.isInteger(weightG) || weightG < 1));
    setBad(invalid);
    if (invalid) return;
    const payload: Record<string, unknown> = {
      seller_sku: code.trim(),
      lead_time_days: type === "made_to_order" ? leadDays : null,
      weight_g: weightG,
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
      <Err error={error} />
      {bad ? <Alert variant="error">{t("errors.invalid")}</Alert> : null}
      <Field label={t("sku.code")} required>
        {(control) => <Input {...control} value={code} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      {!sku ? (
        <Field label={t("sku.type")}>
          {(control) => (
            <select
              className={`${inputClassName} h-12`}
              {...control}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {STOCK_TYPES.map((s) => (
                <option key={s} value={s}>
                  {t(`sku.types.${s}` as never)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      {type === "made_to_order" ? (
        <Field label={t("sku.leadTime")} required>
          {(control) => (
            <Input
              inputMode="numeric"
              {...control}
              value={lead}
              onChange={(e) => setLead(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {!sku ? (
        <Field label={t("sku.mrp")} required>
          {(control) => (
            <Input
              inputMode="decimal"
              {...control}
              value={mrp}
              onChange={(e) => setMrp(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {!sku ? (
        <CommissionLine productId={product.product_id} pricePaise={rupeesToPaise(mrp)} />
      ) : null}
      <Field label={t("sku.weight")}>
        {(control) => (
          <Input
            inputMode="numeric"
            {...control}
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
          />
        )}
      </Field>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("sku.flags")}</legend>
        {FLAGS.map((f) => (
          <label key={f} className="flex min-h-12 items-center gap-3">
            <input
              type="checkbox"
              className="size-5"
              checked={flags.includes(f)}
              onChange={(e) =>
                setFlags(e.target.checked ? [...flags, f] : flags.filter((x) => x !== f))
              }
            />
            <span>{t(`sku.flag.${f}` as never)}</span>
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-12 items-center gap-3">
        <input
          type="checkbox"
          className="size-5"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        <span>{t("sku.active")}</span>
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="lg" disabled={save.isPending}>
          {save.isPending ? t("sku.saving") : t("sku.save")}
        </Button>
        <Button type="button" size="lg" variant="outline" onClick={onDone}>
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
  const [selling, setSelling] = useState(sku.selling_paise ? paiseToRupees(sku.selling_paise) : "");
  const [mrp, setMrp] = useState(paiseToRupees(sku.mrp_paise));
  const [qty, setQty] = useState(sku.stock ? String(sku.stock.on_hand) : "");
  const [threshold, setThreshold] = useState(
    sku.stock?.low_stock_threshold != null ? String(sku.stock.low_stock_threshold) : "",
  );
  const [error, setError] = useState<ProductErrorKey | null>(null);
  const [bad, setBad] = useState(false);

  const savePrice = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const s = rupeesToPaise(selling);
    const m = rupeesToPaise(mrp);
    const invalid = s === null || m === null || s < 1 || m < s;
    setBad(invalid);
    if (invalid) return;
    try {
      await setPrice.mutateAsync({
        skuId: sku.sku_id,
        sellingPaise: s,
        mrpPaise: m,
        idempotencyKey: `${priceId}-${s}-${m}`,
      });
    } catch (err) {
      setError(mapProductError(err));
    }
  };
  const saveStock = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const q = qty.trim() === "" ? NaN : Number(qty);
    const th = threshold.trim() === "" ? null : Number(threshold);
    const invalid =
      !Number.isInteger(q) || q < 0 || (th !== null && (!Number.isInteger(th) || th < 0));
    setBad(invalid);
    if (invalid) return;
    try {
      await setStock.mutateAsync({
        skuId: sku.sku_id,
        onHand: q,
        threshold: th,
        idempotencyKey: `${stockId}-${q}-${th}`,
      });
    } catch (err) {
      setError(mapProductError(err));
    }
  };

  if (archived) return null;
  return (
    <div className="space-y-3">
      <Err error={error} />
      {bad ? <Alert variant="error">{t("errors.invalid")}</Alert> : null}
      <form onSubmit={(e) => void savePrice(e)} noValidate className="grid grid-cols-2 gap-2">
        <Field label={t("money.selling")}>
          {(control) => (
            <Input
              inputMode="decimal"
              {...control}
              value={selling}
              onChange={(e) => setSelling(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("money.mrpLabel")}>
          {(control) => (
            <Input
              inputMode="decimal"
              {...control}
              value={mrp}
              onChange={(e) => setMrp(e.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="outline"
          className="col-span-2"
          disabled={setPrice.isPending}
        >
          {t("money.savePrice")}
        </Button>
        <div className="col-span-2">
          <CommissionLine productId={productId} pricePaise={rupeesToPaise(selling)} />
        </div>
      </form>
      {sku.stock_type === "made_to_order" ? (
        <p className="text-sm text-muted-foreground">{t("stockForm.madeToOrder")}</p>
      ) : (
        <form onSubmit={(e) => void saveStock(e)} noValidate className="grid grid-cols-2 gap-2">
          <Field label={t("stockForm.onHand")}>
            {(control) => (
              <Input
                inputMode="numeric"
                {...control}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("stockForm.threshold")}>
            {(control) => (
              <Input
                inputMode="numeric"
                {...control}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            )}
          </Field>
          <Button
            type="submit"
            variant="outline"
            className="col-span-2"
            disabled={setStock.isPending}
          >
            {t("stockForm.save")}
          </Button>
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">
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
            <PriceStock sku={s} productId={product.product_id} archived={archived} />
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
