import { Card, Checkbox } from "@korza/ui";
import { useTranslations } from "use-intl";
import { useSellerToast } from "../shell/seller-page";
import type { ProductDetail } from "./detail-schema";
import { useSetProductCod } from "./hooks";

/**
 * "Accept cash on delivery for this product" (migration 0287). On by default; off forces online payment for any order
 * carrying this item, the same rule already applied automatically to made-to-order and customised items. Works in
 * every product status but archived (a payment preference, not catalog content: no re-review, no version bump).
 */
export function CodSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("products");
  const save = useSetProductCod();
  const { toast } = useSellerToast();
  if (!product.can_edit_cod) return null;
  return (
    <Card className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("cod.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("cod.hint")}</p>
      </div>
      <Checkbox
        label={t("cod.label")}
        checked={product.cod_allowed}
        disabled={save.isPending}
        onChange={(e) => {
          const next = e.target.checked;
          save.mutate(
            {
              productId: product.product_id,
              codAllowed: next,
              idempotencyKey: crypto.randomUUID(),
            },
            {
              onSuccess: () =>
                toast({ message: t(next ? "cod.onToast" : "cod.offToast"), tone: "success" }),
            },
          );
        }}
      />
      {!product.cod_allowed ? (
        <p className="text-sm text-muted-foreground">{t("cod.offHint")}</p>
      ) : null}
    </Card>
  );
}
