import { Alert, Button, Card, cn, Field, Input, TicketPercent } from "@korza/ui";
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
import { ScopePicker } from "./scope-picker";

function PreviewCard({ f }: { f: FormValues }) {
  const t = useTranslations("sellerCoupons");
  const off =
    f.kind === "percent"
      ? t("offer.percent", { value: f.value || "0" })
      : t("offer.flat", { value: `₹${f.value || "0"}` });
  const offerLine =
    f.kind === "percent" && f.maxDiscount.trim() !== ""
      ? t("offer.capped", { off, cap: `₹${f.maxDiscount}` })
      : off;
  return (
    <Card className="space-y-3 rounded-2xl p-5">
      <h2 className="text-sm font-medium text-muted-foreground">{t("preview.title")}</h2>
      <div className="space-y-2 rounded-xl border border-dashed border-border bg-secondary/30 p-4">
        <div className="flex items-center gap-2">
          <TicketPercent aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <span className="rounded-md bg-primary/10 px-2 py-1 font-mono text-sm font-semibold tracking-wide text-foreground">
            {f.code.trim() !== "" ? f.code.toUpperCase() : t("preview.codePlaceholder")}
          </span>
        </div>
        <p className="text-lg font-semibold">{offerLine}</p>
        {f.title.trim() !== "" ? <p className="text-sm text-muted-foreground">{f.title}</p> : null}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
          {t("preview.minOrder")}: ₹{f.minOrder.trim() !== "" ? f.minOrder : "0"}
        </span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
          {t("preview.budget")}: {f.budget.trim() !== "" ? `₹${f.budget}` : "-"}
        </span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">
          {t("preview.perUser")}: {f.perUser.trim() !== "" ? f.perUser : "-"}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{t("form.youPay")}</p>
    </Card>
  );
}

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
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
      <form onSubmit={submit} noValidate className="space-y-5 lg:col-span-7">
        {save.isError ? (
          <Alert variant="error">{t(`errors.${mapCouponError(save.error)}`)}</Alert>
        ) : null}

        <Card className="space-y-4 rounded-2xl p-5">
          <h2 className="text-base font-semibold">{t("form.sections.codeName")}</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
          </div>
        </Card>

        <Card className="space-y-4 rounded-2xl p-5">
          <h2 className="text-base font-semibold">{t("form.sections.discountBudget")}</h2>
          <fieldset className="space-y-2">
            <legend className="text-base font-medium">{t("form.kind")}</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {(["percent", "flat"] as const).map((k) => {
                const selected = f.kind === k;
                return (
                  <label
                    key={k}
                    className={cn(
                      "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border p-3.5",
                      selected
                        ? "border-primary bg-primary/5 ring-1 ring-primary/20"
                        : "border-border",
                    )}
                  >
                    <input
                      type="radio"
                      name="kind"
                      checked={selected}
                      onChange={() => patch({ kind: k, value: "", maxDiscount: "" })}
                      className="size-5"
                    />
                    {t(`form.kinds.${k}`)}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            <Field
              label={t("form.budget")}
              hint={t("form.budgetHint")}
              error={err("budget")}
              required
            >
              {(c) => (
                <Input
                  {...c}
                  inputMode="decimal"
                  value={f.budget}
                  onChange={(e) => patch({ budget: e.target.value })}
                />
              )}
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label={t("form.perUser")}
              hint={t("form.perUserHint")}
              error={err("perUser")}
              required
            >
              {(c) => (
                <Input
                  {...c}
                  inputMode="numeric"
                  value={f.perUser}
                  onChange={(e) => patch({ perUser: e.target.value })}
                />
              )}
            </Field>
          </div>
        </Card>

        <Card className="space-y-4 rounded-2xl p-5">
          <h2 className="text-base font-semibold">{t("form.sections.scope")}</h2>
          <ScopePicker
            value={{ scope: f.scope, categoryIds: f.categoryIds, productIds: f.productIds }}
            onChange={patch}
            error={err("scope")}
          />
        </Card>

        <Card className="space-y-4 rounded-2xl p-5">
          <h2 className="text-base font-semibold">{t("form.sections.schedule")}</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label={t("form.validFrom")}
              hint={t("form.validFromHint")}
              error={err("validFrom")}
            >
              {(c) => (
                <Input
                  {...c}
                  type="datetime-local"
                  value={f.validFrom}
                  onChange={(e) => patch({ validFrom: e.target.value })}
                />
              )}
            </Field>
            <Field
              label={t("form.validTo")}
              hint={t("form.validToHint")}
              error={err("validTo")}
              required
            >
              {(c) => (
                <Input
                  {...c}
                  type="datetime-local"
                  value={f.validTo}
                  onChange={(e) => patch({ validTo: e.target.value })}
                />
              )}
            </Field>
          </div>
          <div className="space-y-1">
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
          </div>
          <p className="text-sm text-muted-foreground">{t("form.youPay")}</p>
          <Button type="submit" disabled={save.isPending} block className="sm:w-auto">
            {t("form.saveDraft")}
          </Button>
        </Card>
      </form>

      <div className="lg:sticky lg:top-20 lg:col-span-5 lg:self-start">
        <PreviewCard f={f} />
      </div>
    </div>
  );
}
