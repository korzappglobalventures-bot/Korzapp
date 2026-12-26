import { useTranslations } from "next-intl";

/**
 * "Buy now" adds to the existing cart (owner decision 7), so checkout holds everything in the cart, not only the item just
 * chosen. With one item there is nothing to explain.
 */
export function BuyNowNote({ lineCount }: { lineCount: number }) {
  const t = useTranslations("checkout");
  if (lineCount < 2) return null;
  return <p className="max-w-prose text-sm text-muted-foreground">{t("checkout.buyNowNote")}</p>;
}
