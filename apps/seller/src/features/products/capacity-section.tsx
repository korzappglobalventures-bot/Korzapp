import { Alert, Button, Card, Field, inputClassName } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import type { ProductDetail } from "./detail-schema";
import { useProductCapacity, useSetProductCapacity } from "./ops-hooks";

export const CAPACITY_MAX = 100000;

/** "" clears the cap; a whole number from 1 to 100000 sets it; anything else is not valid (null = invalid). */
export function parseCapacity(text: string): number | "clear" | null {
  const s = text.trim();
  if (s === "") return "clear";
  if (!/^[0-9]{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= CAPACITY_MAX ? n : null;
}

/** Lead days stay on each variant; this card sets the product's optional cap on made-to-order units per day (migration 0230). */
export function CapacitySection({ product }: { product: ProductDetail }) {
  const t = useTranslations("wave3Seller");
  const { agentOnly, ready } = useAgentOnly();
  const hasMto = product.skus.some((s) => s.active && s.stock_type === "made_to_order");
  const q = useProductCapacity(product.product_id, ready && !agentOnly && hasMto);
  const save = useSetProductCapacity(product.product_id);
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!hasMto || !ready || agentOnly || q.isError || !q.data) return null;
  const shown = text ?? (q.data.daily_capacity === null ? "" : String(q.data.daily_capacity));
  const parsed = parseCapacity(shown);
  const dirty = parsed !== (q.data.daily_capacity ?? "clear");

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed === null) return;
    setSaved(false);
    save.mutate(
      {
        productId: product.product_id,
        capacity: parsed === "clear" ? null : parsed,
        idempotencyKey: crypto.randomUUID(),
      },
      {
        onSuccess: () => {
          setText(null);
          setSaved(true);
        },
      },
    );
  };

  return (
    <Card className="p-4">
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("capacity.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("capacity.hint")}</p>
        </div>
        {save.isError ? <Alert variant="error">{t("capacity.error")}</Alert> : null}
        {saved && !save.isError ? <Alert variant="success">{t("capacity.saved")}</Alert> : null}
        <Field
          label={t("capacity.label")}
          hint={t("capacity.fieldHint", { max: CAPACITY_MAX })}
          error={parsed === null ? t("capacity.invalid", { max: CAPACITY_MAX }) : undefined}
        >
          {(p) => (
            <input
              {...p}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className={inputClassName}
              value={shown}
              onChange={(e) => {
                setSaved(false);
                setText(e.target.value);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">
          {q.data.daily_capacity === null
            ? t("capacity.notSet")
            : t("capacity.today", { ordered: q.data.ordered_today, cap: q.data.daily_capacity })}
        </p>
        <Button type="submit" disabled={parsed === null || !dirty || save.isPending}>
          {t("capacity.save")}
        </Button>
      </form>
    </Card>
  );
}
