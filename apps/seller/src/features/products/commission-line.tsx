import { bpsToPercentText, commissionPaise, formatPaise } from "@korza/shared";
import { Card } from "@korza/ui";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { shouldQuote, useDebounced } from "./commission";
import { useCommissionQuote } from "./hooks";

function formatFrom(iso: string, locale: "en" | "hi"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(d);
}

/**
 * Advisory commission line beside a price field (migration 0130, api.commission_quote). The server's rule decides every number.
 * Loading, a server error or a delivery-agent-only person all render nothing: saving never depends on it.
 * `detail` adds the upcoming rate change with take-home before and after (live-listing panel).
 */
export function CommissionLine({
  pricePaise,
  productId = null,
  categoryId = null,
  detail = false,
  heading,
}: {
  pricePaise: number | null;
  productId?: string | null;
  categoryId?: string | null;
  detail?: boolean;
  /** When given, the quote is shown as a titled card (and nothing at all when there is no quote). */
  heading?: ReactNode;
}) {
  const t = useTranslations("sellerCommission");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const { agentOnly, ready } = useAgentOnly();
  const typed = useDebounced(pricePaise);
  const enabled = ready && !agentOnly && shouldQuote({ pricePaise: typed, productId, categoryId });
  const q = useCommissionQuote({ productId, categoryId, pricePaise: typed ?? 0 }, enabled);
  const quote = enabled && !q.isError ? q.data : undefined;

  const body = quote ? (
    <div className="space-y-1 text-sm text-muted-foreground">
      <p>
        {t("line", {
          rate: bpsToPercentText(quote.rate_bps),
          commission: formatPaise(quote.commission_paise, locale),
          takeHome: formatPaise(quote.take_home_paise, locale),
        })}
      </p>
      {detail && quote.upcoming ? (
        <p>
          {t("upcoming", {
            date: formatFrom(quote.upcoming.from, locale),
            rate: bpsToPercentText(quote.upcoming.rate_bps),
            before: formatPaise(quote.take_home_paise, locale),
            after: formatPaise(
              quote.base_paise -
                commissionPaise(quote.base_paise, quote.upcoming.rate_bps, quote.rounding),
              locale,
            ),
          })}
        </p>
      ) : null}
      <p>{t("notIncluded")}</p>
    </div>
  ) : null;

  return (
    <div aria-live="polite">
      {heading && body ? (
        <Card className="space-y-2 p-4">
          {heading}
          {body}
        </Card>
      ) : (
        body
      )}
    </div>
  );
}

/** Small per-row "Commission X%" for the products list; renders nothing without a rate. */
export function CommissionRate({ bps }: { bps: number | null | undefined }) {
  const t = useTranslations("sellerCommission");
  if (bps === null || bps === undefined) return null;
  return (
    <p className="text-sm text-muted-foreground">{t("rowRate", { rate: bpsToPercentText(bps) })}</p>
  );
}
