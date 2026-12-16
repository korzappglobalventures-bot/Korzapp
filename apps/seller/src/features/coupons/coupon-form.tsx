import { Alert, Button, Field, Input } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { useSaveCoupon } from "./hooks";
import {
  buildInput,
  emptyForm,
  mapCouponError,
  toForm,
  type FieldKey,
  type FormValues,
} from "./model";
import type { Coupon } from "./schema";

/** New coupon (coupon = undefined) or edit a draft. A draft may be saved half done; the checks that need every field run when it is sent for review. */
export function CouponForm({ coupon }: { coupon?: Coupon }) {
  const t = useTranslations("sellerCoupons");
  const navigate = useNavigate();
  const save = useSaveCoupon();
  const [f, setF] = useState<FormValues>(() => (coupon ? toForm(coupon) : emptyForm()));
  const [bad, setBad] = useState<FieldKey[]>([]);
  const patch = (p: Partial<FormValues>) => setF((x) => ({ ...x, ...p }));
  const err = (k: FieldKey) => (bad.includes(k) ? t(`form.errors.${k}`) : undefined);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const built = buildInput(f, !coupon);
    setBad(built.ok ? [] : built.bad);
    if (!built.ok) return;
    const saved = await save
      .mutateAsync({ id: coupon?.id ?? null, version: coupon?.version ?? null, input: built.input })
      .catch(() => null);
    if (saved) void navigate({ to: "/coupons/$couponId", params: { couponId: saved.id } });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {save.isError ? (
        <Alert variant="error">{t(`errors.${mapCouponError(save.error)}`)}</Alert>
      ) : null}
      <Field label={t("form.code")} hint={t("form.codeHint")} error={err("code")} required>
        {(c) => (
          <Input
            {...c}
            value={f.code}
            maxLength={20}
            autoCapitalize="characters"
            onChange={(e) => patch({ code: e.target.value.toUpperCase() })}
          />
        )}
      </Field>
      <Field label={t("form.title")} hint={t("form.titleHint")}>
        {(c) => (
          <Input
            {...c}
            value={f.title}
            maxLength={80}
            onChange={(e) => patch({ title: e.target.value })}
          />
        )}
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-base font-medium">{t("form.kind")}</legend>
        {(["percent", "flat"] as const).map((k) => (
          <label key={k} className="flex min-h-12 items-center gap-3">
            <input
              type="radio"
              name="kind"
              checked={f.kind === k}
              onChange={() => patch({ kind: k, value: "", maxDiscount: "" })}
              className="size-5"
            />
            {t(`form.kinds.${k}`)}
          </label>
        ))}
      </fieldset>
      <Field
        label={f.kind === "percent" ? t("form.valuePercent") : t("form.valueFlat")}
        error={err("value")}
        required
      >
        {(c) => (
          <Input
            {...c}
            inputMode="decimal"
            value={f.value}
            onChange={(e) => patch({ value: e.target.value })}
          />
        )}
      </Field>
      {f.kind === "percent" ? (
        <Field
          label={t("form.maxDiscount")}
          hint={t("form.maxDiscountHint")}
          error={err("maxDiscount")}
        >
          {(c) => (
            <Input
              {...c}
              inputMode="decimal"
              value={f.maxDiscount}
              onChange={(e) => patch({ maxDiscount: e.target.value })}
            />
          )}
        </Field>
      ) : null}
      <Field label={t("form.minOrder")} hint={t("form.minOrderHint")} error={err("minOrder")}>
        {(c) => (
          <Input
            {...c}
            inputMode="decimal"
            value={f.minOrder}
            onChange={(e) => patch({ minOrder: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("form.budget")} hint={t("form.budgetHint")} error={err("budget")} required>
        {(c) => (
          <Input
            {...c}
            inputMode="decimal"
            value={f.budget}
            onChange={(e) => patch({ budget: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("form.perUser")} hint={t("form.perUserHint")} error={err("perUser")} required>
        {(c) => (
          <Input
            {...c}
            inputMode="numeric"
            value={f.perUser}
            onChange={(e) => patch({ perUser: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("form.validFrom")} hint={t("form.validFromHint")} error={err("validFrom")}>
        {(c) => (
          <Input
            {...c}
            type="datetime-local"
            value={f.validFrom}
            onChange={(e) => patch({ validFrom: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("form.validTo")} hint={t("form.validToHint")} error={err("validTo")} required>
        {(c) => (
          <Input
            {...c}
            type="datetime-local"
            value={f.validTo}
            onChange={(e) => patch({ validTo: e.target.value })}
          />
        )}
      </Field>
      <label className="flex min-h-12 items-center gap-3">
        <input
          type="checkbox"
          checked={f.firstOrder}
          onChange={(e) => patch({ firstOrder: e.target.checked })}
          className="size-5"
        />
        {t("form.firstOrder")}
      </label>
      <label className="flex min-h-12 items-center gap-3">
        <input
          type="checkbox"
          checked={f.autoApply}
          onChange={(e) => patch({ autoApply: e.target.checked })}
          className="size-5"
        />
        {t("form.autoApply")}
      </label>
      <p className="text-sm text-muted-foreground">{t("form.youPay")}</p>
      <Button type="submit" disabled={save.isPending}>
        {t("form.saveDraft")}
      </Button>
    </form>
  );
}
