import { useTranslations } from "use-intl";
import { CommissionLine } from "./commission-line";
import type { ProductDetail } from "./detail-schema";
import { RateRequestSection } from "./rate-request-form";

/**
 * Live-listing detail panel: the current commission rate and any approved change coming up, at the listing's lowest selling price (advisory only),
 * and, for a published or paused listing, the form to ask for a lower rate.
 */
export function CommissionPanel({ product }: { product: ProductDetail }) {
  const t = useTranslations("sellerCommission");
  if (product.status !== "published" && product.status !== "paused") return null;
  const prices = product.skus
    .filter((s) => s.active && s.selling_paise !== null)
    .map((s) => s.selling_paise as number);
  if (prices.length === 0) return null;
  const lowest = Math.min(...prices);
  return (
    <div className="space-y-4">
      <CommissionLine
        detail
        productId={product.product_id}
        pricePaise={lowest}
        heading={
          <>
            <h2 className="text-base font-semibold">{t("panelTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("panelHint")}</p>
          </>
        }
      />
      <RateRequestSection productId={product.product_id} pricePaise={lowest} />
    </div>
  );
}
