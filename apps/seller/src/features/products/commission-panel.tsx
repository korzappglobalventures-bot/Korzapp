import { useTranslations } from "use-intl";
import { CommissionLine } from "./commission-line";
import type { ProductDetail } from "./detail-schema";

/** Live-listing detail panel: the current commission rate and any approved change coming up, at the listing's lowest selling price. Advisory only. */
export function CommissionPanel({ product }: { product: ProductDetail }) {
  const t = useTranslations("sellerCommission");
  if (product.status !== "published") return null;
  const prices = product.skus
    .filter((s) => s.active && s.selling_paise !== null)
    .map((s) => s.selling_paise as number);
  if (prices.length === 0) return null;
  return (
    <CommissionLine
      detail
      productId={product.product_id}
      pricePaise={Math.min(...prices)}
      heading={
        <>
          <h2 className="text-base font-semibold">{t("panelTitle")}</h2>
          <p className="text-sm text-muted-foreground">{t("panelHint")}</p>
        </>
      }
    />
  );
}
