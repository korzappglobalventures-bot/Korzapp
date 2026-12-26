import { Alert, Card, Checkbox } from "@korza/ui";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import type { ProductDetail } from "./detail-schema";
import { useSetPauseAtZero, useStockRule } from "./ops-hooks";

/**
 * "Hide this product when it sells out" (migration 0231). Off by default. The low-stock alert level is the number each variant already has under
 * Variants and stock; this card only explains where the alert shows up. Renders nothing for made-to-order products, a failed read or a delivery agent.
 */
export function StockRuleSection({ product }: { product: ProductDetail }) {
  const t = useTranslations("wave3Seller");
  const { agentOnly, ready } = useAgentOnly();
  const tracked = product.skus.filter((s) => s.active && s.stock_type !== "made_to_order");
  const hasMto = product.skus.some((s) => s.active && s.stock_type === "made_to_order");
  const show = ready && !agentOnly && tracked.length > 0 && !hasMto;
  const q = useStockRule(product.product_id, show);
  const save = useSetPauseAtZero(product.product_id);
  if (!show || q.isError || !q.data) return null;
  const rule = q.data;

  return (
    <Card className="space-y-3 p-4">
      <div className="space-y-1">
        <h2 className="text-base font-semibold">{t("stockRule.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("stockRule.hint")}</p>
      </div>
      {save.isError ? <Alert variant="error">{t("stockRule.error")}</Alert> : null}
      {rule.auto_paused ? <Alert variant="info">{t("stockRule.autoPaused")}</Alert> : null}
      <Checkbox
        label={t("stockRule.label")}
        checked={rule.pause_at_zero}
        disabled={save.isPending}
        onChange={(e) =>
          save.mutate({
            productId: product.product_id,
            enabled: e.target.checked,
            idempotencyKey: crypto.randomUUID(),
          })
        }
      />
      <p className="text-sm text-muted-foreground">{t("stockRule.alertHint")}</p>
    </Card>
  );
}
