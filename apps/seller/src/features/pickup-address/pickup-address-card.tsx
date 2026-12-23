import { GST_STATES } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  inputClassName,
  useDelayed,
} from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { hashOf } from "../products/errors";
import { mapPickupAddressError, type PickupAddressErrorKey } from "./errors";
import { usePickupAddress, useSavePickupAddress } from "./hooks";
import type { PickupAddress } from "./schema";

const PINCODE = /^[1-9][0-9]{5}$/;

function AddressForm({ current }: { current: PickupAddress }) {
  const t = useTranslations("delivery");
  const save = useSavePickupAddress();
  const [formId] = useState(() => crypto.randomUUID());
  const a = current.address ?? {};
  const [line1, setLine1] = useState(a["line1"] ?? "");
  const [line2, setLine2] = useState(a["line2"] ?? "");
  const [city, setCity] = useState(a["city"] ?? "");
  const [stateCode, setStateCode] = useState(a["state_code"] ?? "");
  const [pincode, setPincode] = useState(current.pincode ?? "");
  const [errors, setErrors] = useState<{
    line1?: string;
    line2?: string;
    city?: string;
    state?: string;
    pincode?: string;
  }>({});
  const [error, setError] = useState<PickupAddressErrorKey | null>(null);
  const [done, setDone] = useState(false);
  const readOnly = !current.can_edit;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);
    const next: typeof errors = {};
    if (line1.trim().length < 3 || line1.trim().length > 120)
      next.line1 = t("pickupAddress.line1Invalid");
    if (line2.trim().length > 120) next.line2 = t("pickupAddress.line2Invalid");
    if (city.trim().length < 2 || city.trim().length > 60)
      next.city = t("pickupAddress.cityInvalid");
    if (!GST_STATES.some((s) => s.code === stateCode)) next.state = t("pickupAddress.stateInvalid");
    if (!PINCODE.test(pincode.trim())) next.pincode = t("pickupAddress.pincodeInvalid");
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    const stateName = GST_STATES.find((s) => s.code === stateCode)?.name ?? stateCode;
    const address: Record<string, string> = {
      line1: line1.trim(),
      city: city.trim(),
      state_code: stateCode,
      state: stateName,
    };
    if (line2.trim()) address["line2"] = line2.trim();
    const label = current.label ?? t("pickupAddress.defaultLabel");
    try {
      await save.mutateAsync({
        sellerId: current.seller_id,
        expectedVersion: current.version,
        label,
        address,
        pincode: pincode.trim(),
        idempotencyKey: `${formId}-${current.version}-${hashOf({ label, address, p: pincode.trim() })}`,
      });
      setDone(true);
    } catch (err) {
      setError(mapPickupAddressError(err));
    }
  };

  return (
    <Card className="rounded-2xl p-5">
      <h2 className="mb-1 text-base font-semibold">{t("pickupAddress.title")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("pickupAddress.hint")}</p>
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        {readOnly ? <Alert variant="info">{t("pickupAddress.readOnly")}</Alert> : null}
        {!current.has_address && !readOnly ? (
          <Alert variant="info">{t("pickupAddress.none")}</Alert>
        ) : null}
        {error ? (
          <Alert variant="error">{t(`pickupAddress.errors.${error}` as never)}</Alert>
        ) : null}
        {done ? <Alert variant="success">{t("pickupAddress.done")}</Alert> : null}
        <Field label={t("pickupAddress.line1")} error={errors.line1}>
          {(control) => (
            <Input
              size="lg"
              autoComplete="address-line1"
              disabled={readOnly}
              {...control}
              value={line1}
              onChange={(e) => setLine1(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("pickupAddress.line2")} error={errors.line2}>
          {(control) => (
            <Input
              size="lg"
              autoComplete="address-line2"
              disabled={readOnly}
              {...control}
              value={line2}
              onChange={(e) => setLine2(e.target.value)}
            />
          )}
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label={t("pickupAddress.city")} error={errors.city}>
            {(control) => (
              <Input
                size="lg"
                autoComplete="address-level2"
                disabled={readOnly}
                {...control}
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("pickupAddress.pincode")} error={errors.pincode}>
            {(control) => (
              <Input
                size="lg"
                inputMode="numeric"
                maxLength={6}
                autoComplete="postal-code"
                disabled={readOnly}
                {...control}
                value={pincode}
                onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
              />
            )}
          </Field>
        </div>
        <Field label={t("pickupAddress.state")} error={errors.state}>
          {(control) => (
            <select
              className={`${inputClassName} h-12`}
              disabled={readOnly}
              {...control}
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
            >
              <option value="">{t("pickupAddress.statePlaceholder")}</option>
              {GST_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!readOnly ? (
          <Button type="submit" size="lg" className="w-full" disabled={save.isPending}>
            {save.isPending ? t("saving") : t("pickupAddress.save")}
          </Button>
        ) : null}
      </form>
    </Card>
  );
}

/** Settings → Delivery: add or change the one pickup address (api.get_pickup_address / set_pickup_address, 0110). */
export function PickupAddressCard() {
  const t = useTranslations("delivery");
  const q = usePickupAddress();
  const showSkeleton = useDelayed(q.isPending);
  if (q.isError) {
    return (
      <EmptyState
        role="alert"
        title={t("pickupAddress.loadError")}
        hint={t("loadErrorHint")}
        action={
          <Button size="lg" onClick={() => void q.refetch()}>
            {t("retry")}
          </Button>
        }
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? <Skeleton className="h-64 w-full" aria-busy="true" /> : null;
  }
  return <AddressForm current={q.data} />;
}
