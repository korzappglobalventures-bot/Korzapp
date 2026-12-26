import { isServedCity, SERVED_CITIES, SERVED_STATES } from "@korza/shared";
import { Button, Card, Field, Input, Select, focusFirstInvalid } from "@korza/ui";
import { useRef, useState, type FormEvent } from "react";
import { StepMessage } from "./step-message";
import { useTranslations } from "use-intl";
import { encryptBankAccount, type DetailsPatch } from "./api";
import { clearDrafts, useDraft } from "./drafts";
import { mapActionError, type ActionErrorKey } from "./create-error";
import { useUpdateApplication } from "./hooks";
import type { Application } from "./schema";

const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT = /^[0-9]{9,18}$/;
const PINCODE = /^[1-9][0-9]{5}$/;

/** djb2: stable for equal input. An idempotency key is the form id plus this, so a retry of the same input reuses the key. */
function hash(value: unknown): string {
  let h = 5381;
  for (const ch of JSON.stringify(value)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(16);
}

/**
 * Bank account step. The account number is typed twice, goes to the encrypt Edge Function, and only ciphertext plus the last four digits reach
 * api.update_seller_application (a new account always starts pending; finance verifies it later). Saving again replaces a pending account.
 */
export function BankForm({ app, onSaved }: { app: Application; onSaved?: () => void }) {
  const t = useTranslations("onboarding");
  const update = useUpdateApplication();
  const [formId] = useState(() => crypto.randomUUID());
  const [holder, setHolder] = useDraft(
    app.seller_id,
    "b.holder",
    app.bank?.holder ?? app.legal_name ?? "",
  );
  const [account, setAccount] = useDraft(app.seller_id, "b.account", "");
  const [again, setAgain] = useDraft(app.seller_id, "b.again", "");
  const [ifsc, setIfsc] = useDraft(app.seller_id, "b.ifsc", app.bank?.ifsc ?? "");
  const [errors, setErrors] = useState<{
    holder?: string;
    account?: string;
    again?: string;
    ifsc?: string;
  }>({});
  const [error, setError] = useState<ActionErrorKey | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const h = holder.trim();
    const acc = account.replace(/[\s-]/g, "");
    const code = ifsc.trim().toUpperCase();
    const next: typeof errors = {};
    if (h.length < 2 || h.length > 120) next.holder = t("actions.bank.holderInvalid");
    if (!ACCOUNT.test(acc)) next.account = t("actions.bank.accountInvalid");
    else if (again.replace(/[\s-]/g, "") !== acc) next.again = t("actions.bank.accountMismatch");
    // An account is already saved and nothing new was typed: "Save and continue" just moves on.
    if (
      app.bank &&
      acc === "" &&
      again.trim() === "" &&
      code === app.bank.ifsc &&
      h === app.bank.holder
    ) {
      setErrors({});
      onSaved?.();
      return;
    }
    if (!IFSC.test(code)) next.ifsc = t("actions.bank.ifscInvalid");
    setErrors(next);
    if (Object.keys(next).length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      const c = await encryptBankAccount(app.seller_id, acc);
      const patch: DetailsPatch = {
        bank: {
          holder: h,
          ifsc: code,
          account_enc: c.enc,
          account_last4: c.last4,
          key_id: c.key_id,
        },
      };
      await update.mutateAsync({
        sellerId: app.seller_id,
        expectedVersion: app.version,
        patch,
        idempotencyKey: `${formId}-${app.version}-${hash({ h, code, l: c.last4 })}`,
      });
      clearDrafts(app.seller_id, ["b.holder", "b.account", "b.again", "b.ifsc"]);
      setAccount("");
      setAgain("");
      onSaved?.();
    } catch (err) {
      setError(mapActionError(err));
    }
  };

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("actions.bank.title")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("actions.bank.hint")}</p>
      {app.bank ? (
        <p className="mb-3 text-sm">
          {t("actions.bank.saved", { last4: app.bank.account_last4, ifsc: app.bank.ifsc })}
        </p>
      ) : null}
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label={t("actions.bank.holder")} required error={errors.holder}>
          {(control) => (
            <Input
              size="lg"
              autoComplete="off"
              {...control}
              value={holder}
              onChange={(e) => setHolder(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("actions.bank.account")}
          required
          hint={t("actions.bank.accountHint")}
          error={errors.account}
        >
          {(control) => (
            <Input
              size="lg"
              inputMode="numeric"
              autoComplete="off"
              {...control}
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("actions.bank.again")} required error={errors.again}>
          {(control) => (
            <Input
              size="lg"
              inputMode="numeric"
              autoComplete="off"
              {...control}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("actions.bank.ifsc")}
          required
          hint={t("actions.bank.ifscHint")}
          error={errors.ifsc}
        >
          {(control) => (
            <Input
              size="lg"
              autoCapitalize="characters"
              autoComplete="off"
              {...control}
              value={ifsc}
              onChange={(e) => setIfsc(e.target.value)}
            />
          )}
        </Field>
        <StepMessage error={error} checkFields={Object.keys(errors).length > 0} />
        <Button type="submit" size="lg" className="w-full" disabled={update.isPending}>
          {update.isPending ? t("actions.saving") : t("actions.saveAndContinue")}
        </Button>
      </form>
    </Card>
  );
}

/** Pickup address step: the warehouse the seller dispatches from (api.update_seller_application 'warehouse'). */
export function PickupForm({ app, onSaved }: { app: Application; onSaved?: () => void }) {
  const t = useTranslations("onboarding");
  const update = useUpdateApplication();
  const [formId] = useState(() => crypto.randomUUID());
  const a = (app.warehouse?.address ?? {}) as Record<string, string | undefined>;
  const [line1, setLine1] = useDraft(app.seller_id, "p.line1", a["line1"] ?? "");
  const [line2, setLine2] = useDraft(app.seller_id, "p.line2", a["line2"] ?? "");
  const [city, setCity] = useDraft(app.seller_id, "p.city", a["city"] ?? "");
  const [stateCode, setStateCode] = useDraft(
    app.seller_id,
    "p.state",
    a["state_code"] ?? app.home_state_code,
  );
  const [pincode, setPincode] = useDraft(app.seller_id, "p.pin", app.warehouse?.pincode ?? "");
  const [errors, setErrors] = useState<{ line1?: string; city?: string; pincode?: string }>({});
  const [error, setError] = useState<ActionErrorKey | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const next: typeof errors = {};
    if (line1.trim().length < 3 || line1.trim().length > 120)
      next.line1 = t("actions.pickup.line1Invalid");
    if (!isServedCity(stateCode, city)) next.city = t("actions.pickup.cityInvalid");
    if (!PINCODE.test(pincode.trim())) next.pincode = t("actions.pickup.pincodeInvalid");
    setErrors(next);
    if (Object.keys(next).length > 0) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    const stateName = SERVED_STATES.find((s) => s.code === stateCode)?.name ?? stateCode;
    const address: Record<string, string> = {
      line1: line1.trim(),
      city: city.trim(),
      state_code: stateCode,
      state: stateName,
    };
    if (line2.trim()) address["line2"] = line2.trim();
    const patch: DetailsPatch = {
      warehouse: {
        label: app.warehouse?.label ?? t("actions.pickup.defaultLabel"),
        address,
        pincode: pincode.trim(),
      },
    };
    // Same address as the one saved: "Save and continue" just moves on.
    if (
      app.warehouse &&
      JSON.stringify(app.warehouse.address) === JSON.stringify(address) &&
      app.warehouse.pincode === pincode.trim()
    ) {
      onSaved?.();
      return;
    }
    try {
      await update.mutateAsync({
        sellerId: app.seller_id,
        expectedVersion: app.version,
        patch,
        idempotencyKey: `${formId}-${app.version}-${hash(patch)}`,
      });
      clearDrafts(app.seller_id, ["p.line1", "p.line2", "p.city", "p.state", "p.pin"]);
      onSaved?.();
    } catch (err) {
      setError(mapActionError(err));
    }
  };

  return (
    <Card className="p-4">
      <h2 className="mb-1 text-base font-semibold">{t("actions.pickup.title")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("actions.pickup.hint")}</p>
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        <Field label={t("actions.pickup.line1")} required error={errors.line1}>
          {(control) => (
            <Input
              size="lg"
              autoComplete="address-line1"
              {...control}
              value={line1}
              onChange={(e) => setLine1(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("actions.pickup.line2")} optionalLabel={t("actions.optional")}>
          {(control) => (
            <Input
              size="lg"
              autoComplete="address-line2"
              {...control}
              value={line2}
              onChange={(e) => setLine2(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("actions.pickup.city")} required error={errors.city}>
          {(control) => (
            <Select size="lg" {...control} value={city} onChange={(e) => setCity(e.target.value)}>
              <option value="">{t("actions.pickup.cityPlaceholder")}</option>
              {SERVED_CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("actions.pickup.state")} required>
          {(control) => (
            <Select
              size="lg"
              {...control}
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
            >
              {SERVED_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("actions.pickup.pincode")} required error={errors.pincode}>
          {(control) => (
            <Input
              size="lg"
              inputMode="numeric"
              maxLength={6}
              autoComplete="postal-code"
              {...control}
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
        <StepMessage error={error} checkFields={Object.keys(errors).length > 0} />
        <Button type="submit" size="lg" className="w-full" disabled={update.isPending}>
          {update.isPending ? t("actions.saving") : t("actions.saveAndContinue")}
        </Button>
      </form>
    </Card>
  );
}
