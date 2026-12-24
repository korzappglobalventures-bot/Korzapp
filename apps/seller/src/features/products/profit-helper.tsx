import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, Field, MoneyInput } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { shouldQuote, useDebounced } from "./commission";
import { useCommissionQuote } from "./hooks";
import { useSetSkuCost, useSkuCosts } from "./ops-hooks";

/** What is left of the selling price after the commission, less the seller's own cost. Both in paise. Can be negative. */
export function estimateProfit(takeHomePaise: number, costPaise: number): number {
  return takeHomePaise - costPaise;
}

/**
 * Optional private cost price and an estimated profit for one variant (migration 0237). The cost is the seller's own number, stored only for
 * them (never shown to customers or staff). The estimate is the server's commission quote minus that cost; delivery charges, GST, TCS and
 * TDS are not included and the screen says so. Any failure to read the cost hides the whole block: saving a price never depends on it.
 */
export function ProfitHelper({
  productId,
  skuId,
  sellingPaise,
}: {
  productId: string;
  skuId: string;
  sellingPaise: number | null;
}) {
  const t = useTranslations("wave3Seller");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const { agentOnly, ready } = useAgentOnly();
  const costs = useSkuCosts(productId, ready && !agentOnly);
  const save = useSetSkuCost(productId);
  const typed = useDebounced(sellingPaise);
  const quoteOn = ready && !agentOnly && shouldQuote({ pricePaise: typed, productId });
  const quote = useCommissionQuote(
    { productId, categoryId: null, pricePaise: typed ?? 0 },
    quoteOn,
  );
  const [draft, setDraft] = useState<number | null | undefined>(undefined);
  const [saved, setSaved] = useState(false);

  if (!ready || agentOnly || costs.isError || !costs.data) return null;
  const stored = costs.data.items.find((i) => i.sku_id === skuId)?.cost_paise ?? null;
  const shown = draft === undefined ? stored : draft;
  const dirty = shown !== stored;
  const q = quoteOn && !quote.isError ? quote.data : undefined;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSaved(false);
    save.mutate(
      { skuId, costPaise: shown, idempotencyKey: crypto.randomUUID() },
      {
        onSuccess: () => {
          setDraft(undefined);
          setSaved(true);
        },
      },
    );
  };

  const profit = q && stored !== null ? estimateProfit(q.take_home_paise, stored) : null;

  return (
    <Card className="space-y-3 p-4">
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div className="space-y-1">
          <h3 className="font-semibold">{t("profit.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("profit.hint")}</p>
        </div>
        {save.isError ? <Alert variant="error">{t("profit.error")}</Alert> : null}
        {saved && !save.isError ? <Alert variant="success">{t("profit.saved")}</Alert> : null}
        <Field label={t("profit.costLabel")} optionalLabel={t("profit.optional")}>
          {(control) => (
            <MoneyInput
              size="lg"
              {...control}
              valuePaise={shown}
              onValuePaiseChange={(v) => {
                setSaved(false);
                setDraft(v);
              }}
            />
          )}
        </Field>
        <Button type="submit" variant="outline" disabled={!dirty || save.isPending}>
          {shown === null && stored !== null ? t("profit.clear") : t("profit.save")}
        </Button>
      </form>
      <div aria-live="polite" className="space-y-1 text-sm text-muted-foreground">
        {profit !== null ? (
          <p className="font-medium text-foreground">
            {profit >= 0
              ? t("profit.estimate", { amount: formatPaise(profit, locale) })
              : t("profit.estimateLoss", { amount: formatPaise(-profit, locale) })}
          </p>
        ) : (
          <p>{stored === null ? t("profit.noCost") : t("profit.noQuote")}</p>
        )}
        <p>{t("profit.notIncluded")}</p>
      </div>
    </Card>
  );
}
