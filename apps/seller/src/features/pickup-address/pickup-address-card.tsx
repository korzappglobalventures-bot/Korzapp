import { isServedCity, SERVED_CITIES, SERVED_STATES } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Field,
  FormMessage,
  Input,
  Select,
  Skeleton,
  focusFirstInvalid,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type FormEvent } from "react";
import { useSellerToast } from "../shell/seller-page";
import { useTranslations } from "use-intl";
import { hashOf } from "../products/errors";
import { mapPickupAddressError, type PickupAddressErrorKey } from "./errors";
import { usePickupAddress, useSavePickupAddress } from "./hooks";
import type { PickupAddress } from "./schema";

const PINCODE = /^[1-9][0-9]{5}$/;

function AddressForm({
  current,
  readOnlyNoteAbove = false,
}: {
  current: PickupAddress;
  readOnlyNoteAbove?: boolean;
}) {
  const t = useTranslations("delivery");
  const save = useSavePickupAddress();
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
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
    if (!SERVED_STATES.some((s) => s.code === stateCode))
      next.state = t("pickupAddress.stateInvalid");
    if (!isServedCity(stateCode, city)) next.city = t("pickupAddress.cityInvalid");
    if (!PINCODE.test(pincode.trim())) next.pincode = t("pickupAddress.pincodeInvalid");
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
      toast({ message: t("pickupAddress.done"), tone: "success" });
    } catch (err) {
      setError(mapPickupAddressError(err));
    }
  };

  return (
    <Card className="rounded-2xl p-5">
      <h2 className="mb-1 text-base font-semibold">{t("pickupAddress.title")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">{t("pickupAddress.hint")}</p>
      <form ref={formRef} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        {readOnly && !readOnlyNoteAbove ? (
          <Alert variant="info">{t("pickupAddress.readOnly")}</Alert>
        ) : null}
        {!current.has_address && !readOnly ? (
          <Alert variant="info">{t("pickupAddress.none")}</Alert>
        ) : null}
        <Field label={t("pickupAddress.line1")} required error={errors.line1}>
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
          <Field label={t("pickupAddress.city")} required error={errors.city}>
            {(control) => (
              <Select
                size="lg"
                disabled={readOnly}
                {...control}
                value={city}
                onChange={(e) => setCity(e.target.value)}
              >
                <option value="">{t("pickupAddress.cityPlaceholder")}</option>
                {SERVED_CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label={t("pickupAddress.pincode")} required error={errors.pincode}>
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
        <Field label={t("pickupAddress.state")} required error={errors.state}>
          {(control) => (
            <Select
              size="lg"
              disabled={readOnly}
              {...control}
              value={stateCode}
              onChange={(e) => setStateCode(e.target.value)}
            >
              <option value="">{t("pickupAddress.statePlaceholder")}</option>
              {SERVED_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {!readOnly ? (
          <div className="space-y-2">
            <FormMessage tone={error ? "error" : "success"}>
              {error
                ? t(`pickupAddress.errors.${error}` as never)
                : done
                  ? t("pickupAddress.done")
                  : null}
            </FormMessage>
            {/* Outline: the page's one filled button is "Save settings" (one primary per view, DESIGN 3.5). */}
            <Button
              type="submit"
              variant="outline"
              size="lg"
              className="w-full"
              disabled={save.isPending}
            >
              {save.isPending ? t("saving") : t("pickupAddress.save")}
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  );
}

/** Settings → Delivery: add or change the one pickup address (api.get_pickup_address / set_pickup_address, 0110). */
export function PickupAddressCard({
  query,
  readOnlyNoteAbove = false,
}: {
  query?: ReturnType<typeof usePickupAddress>;
  /** The page already says once, under its title, why nothing can be changed: the card does not repeat it. */
  readOnlyNoteAbove?: boolean;
} = {}) {
  const t = useTranslations("delivery");
  // The delivery page reads the address itself (one skeleton for the whole page) and hands the query in, so the
  // card does not mount a second observer that would refetch a failed read.
  const own = usePickupAddress({ enabled: query === undefined });
  const q = query ?? own;
  const showSkeleton = useDelayed(q.isPending);
  if (q.isError) {
    return (
      <ErrorState
        headingLevel={2}
        title={t("pickupAddress.loadError")}
        hint={t("loadErrorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? <Skeleton className="h-64 w-full" aria-busy="true" /> : null;
  }
  return <AddressForm current={q.data} readOnlyNoteAbove={readOnlyNoteAbove} />;
}
