import { Alert, Button, Card, Field, Input, inputClassName } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { bpsToPercent, rupeesToPaise } from "./helpers";
import { useQuote } from "./hooks";
import {
  CategorySelect,
  PanelHeading,
  ProductPicker,
  useDate,
  useErrorText,
  useMoney,
} from "./parts";
import type { FeeProduct } from "./schema";

export function CalculatorTab({ focus }: { focus: boolean }) {
  const t = useTranslations("adminFees");
  const errorText = useErrorText();
  const money = useMoney();
  const date = useDate();
  const quote = useQuote();
  const [mode, setMode] = useState<"product" | "category">("product");
  const [product, setProduct] = useState<FeeProduct | null>(null);
  const [categoryId, setCategoryId] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState("1");
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setError(null);
    if (mode === "product" && !product) return setError("productRequired");
    if (mode === "category" && !categoryId) return setError("categoryRequired");
    const pricePaise = rupeesToPaise(price);
    if (pricePaise === null || pricePaise < 1) return setError("priceInvalid");
    const n = /^\d{1,5}$/.test(qty.trim()) ? Number(qty) : 0;
    if (n < 1 || n > 10000) return setError("qtyInvalid");
    quote.mutate(
      {
        productId: mode === "product" ? (product?.id ?? null) : null,
        categoryId: mode === "category" ? categoryId : null,
        pricePaise,
        qty: n,
      },
      { onError: (e) => setError(e.message) },
    );
  };
  const q = quote.data;
  return (
    <section aria-labelledby="fees-calc" className="space-y-3">
      <PanelHeading id="fees-calc" focus={focus}>
        {t("calculator.heading")}
      </PanelHeading>
      <p className="text-sm text-muted-foreground">{t("calculator.intro")}</p>
      <form
        className="max-w-xl space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <Field label={t("calculator.modeLabel")}>
          {(c) => (
            <select
              {...c}
              className={inputClassName}
              value={mode}
              onChange={(e) => setMode(e.target.value as "product" | "category")}
            >
              <option value="product">{t("calculator.modeProduct")}</option>
              <option value="category">{t("calculator.modeCategory")}</option>
            </select>
          )}
        </Field>
        {mode === "product" ? (
          <ProductPicker picked={product} onPick={setProduct} />
        ) : (
          <CategorySelect value={categoryId} onChange={setCategoryId} />
        )}
        <div className="grid grid-cols-2 gap-2">
          <Field label={t("calculator.priceLabel")} hint={t("calculator.priceHint")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("calculator.qtyLabel")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="numeric"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            )}
          </Field>
        </div>
        {error ? (
          <Alert variant="error">
            {["productRequired", "categoryRequired", "priceInvalid", "qtyInvalid"].includes(error)
              ? t(`calculator.${error}` as never)
              : errorText(error)}
          </Alert>
        ) : null}
        <Button type="submit" disabled={quote.isPending}>
          {t("calculator.calculate")}
        </Button>
      </form>
      {q ? (
        <Card className="max-w-xl space-y-2 p-4 text-sm">
          <h3 className="text-base font-semibold">{t("calculator.resultHeading")}</h3>
          <dl className="grid grid-cols-2 gap-1">
            <dt className="text-muted-foreground">{t("calculator.rate")}</dt>
            <dd className="tabular-nums">
              {q.rate_bps === null ? t("calculator.noRate") : bpsToPercent(q.rate_bps)}
              {q.rate_scope ? ` (${t(`scopeShort.${q.rate_scope}` as never)})` : ""}
            </dd>
            <dt className="text-muted-foreground">{t("calculator.base")}</dt>
            <dd className="tabular-nums">{money(q.base_paise)}</dd>
            <dt className="text-muted-foreground">{t("calculator.commission")}</dt>
            <dd className="tabular-nums">
              {q.commission_paise === null ? "—" : money(q.commission_paise)}
            </dd>
            <dt className="text-muted-foreground">{t("calculator.takeHome")}</dt>
            <dd className="tabular-nums">
              {q.take_home_paise === null ? "—" : money(q.take_home_paise)}
            </dd>
          </dl>
          {q.upcoming ? (
            <p>
              {t("calculator.upcoming", {
                date: date(q.upcoming.from),
                rate: bpsToPercent(q.upcoming.rate_bps),
              })}
            </p>
          ) : null}
        </Card>
      ) : null}
      <Alert variant="info">{t("calculator.notIncluded")}</Alert>
    </section>
  );
}
