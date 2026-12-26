import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ErrorState,
  Field,
  FieldErrorRow,
  FormMessage,
  Input,
  MoneyInput,
  Skeleton,
  cn,
  focusFirstInvalid,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { PickupAddressCard } from "../pickup-address/pickup-address-card";
import { usePickupAddress } from "../pickup-address/hooks";
import { hashOf } from "../products/errors";
import { useSellerToast } from "../shell/seller-page";
import { mapDeliveryError } from "./errors";
import { useDeliverySettings, useSaveDeliverySettings } from "./hooks";
import { ZonesCard } from "./zones";
import {
  DAYS,
  type DeliverySettings,
  type Day,
  type PickupHours,
  type SettingsPatch,
  type Slot,
} from "./schema";

interface DayState {
  open: boolean;
  from: string;
  to: string;
}

function initialDays(hours: DeliverySettings["pickup_hours"]): Record<Day, DayState> {
  const out = {} as Record<Day, DayState>;
  for (const d of DAYS) {
    const h = hours?.[d];
    out[d] = h
      ? { open: true, from: h.open, to: h.close }
      : { open: false, from: "10:00", to: "18:00" };
  }
  return out;
}

/** A live summary pill: tinted once the thing it names is on or has a count, muted otherwise. */
function StatusPill({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-3 py-1 text-sm font-medium",
        on ? "bg-success/10 text-success" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function Form({
  settings,
  address,
}: {
  settings: DeliverySettings;
  address: ReturnType<typeof usePickupAddress>;
}) {
  const t = useTranslations("delivery");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const save = useSaveDeliverySettings();
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [formId] = useState(() => crypto.randomUUID());
  const formDomId = `delivery-settings-${formId}`;
  const [selfOn, setSelfOn] = useState(settings.self_enabled);
  const [feePaise, setFeePaise] = useState<number | null>(settings.self_fee_paise);
  const [freePaise, setFreePaise] = useState<number | null>(settings.self_free_above_paise);
  const [pickupOn, setPickupOn] = useState(settings.pickup_enabled);
  const [days, setDays] = useState(initialDays(settings.pickup_hours));
  const [cutoff, setCutoff] = useState(settings.cutoff_time ?? "");
  const [slots, setSlots] = useState<Slot[]>(settings.slots ?? []);
  const [result, setResult] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [fieldError, setFieldError] = useState<{
    fee?: boolean;
    hours?: boolean;
    slots?: boolean;
  }>({});
  const readOnly = !settings.can_edit;

  /** The changes the form holds against what the server stores: empty when nothing was edited. */
  const buildPatch = (): SettingsPatch => {
    const hours: PickupHours = {};
    for (const d of DAYS)
      hours[d] = days[d].open ? { open: days[d].from, close: days[d].to } : null;
    const openDays = DAYS.filter((d) => days[d].open);
    const patch: SettingsPatch = {};
    if (selfOn !== settings.self_enabled) patch.self_enabled = selfOn;
    if (pickupOn !== settings.pickup_enabled) patch.pickup_enabled = pickupOn;
    if (feePaise !== settings.self_fee_paise) patch.self_fee_paise = feePaise;
    if (freePaise !== settings.self_free_above_paise) patch.self_free_above_paise = freePaise;
    if (pickupOn || settings.pickup_hours) {
      const same = JSON.stringify(hours) === JSON.stringify(normalise(settings.pickup_hours));
      if (!same && openDays.length > 0) patch.pickup_hours = hours;
    }
    if (cutoff !== (settings.cutoff_time ?? "")) patch.cutoff_time = cutoff === "" ? null : cutoff;
    const sortedSlots = [...slots].sort((a, b) => a.from.localeCompare(b.from));
    if (JSON.stringify(sortedSlots) !== JSON.stringify(settings.slots ?? [])) {
      patch.slots = sortedSlots.length === 0 ? null : sortedSlots;
    }
    return patch;
  };
  // The save bar shows only while there is something to save (owner decision 13).
  const dirty = Object.keys(buildPatch()).length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    const hours: PickupHours = {};
    for (const d of DAYS)
      hours[d] = days[d].open ? { open: days[d].from, close: days[d].to } : null;
    const openDays = DAYS.filter((d) => days[d].open);
    const bad = {
      fee: selfOn && feePaise === null,
      hours:
        pickupOn &&
        (openDays.length === 0 ||
          openDays.some((d) => !days[d].from || !days[d].to || days[d].to <= days[d].from)),
    };
    const slotsBad = slotsInvalid(slots);
    setFieldError({ ...bad, ...(slotsBad ? { slots: true } : {}) });
    if (bad.fee || bad.hours || slotsBad) {
      setResult({ tone: "error", text: t("errors.checkFields") });
      // Focus the first field that needs a change once the errors have rendered (DESIGN 3.6).
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }

    const patch = buildPatch();
    if (Object.keys(patch).length === 0) {
      setResult({ tone: "success", text: t("saved") });
      return;
    }
    try {
      await save.mutateAsync({
        sellerId: settings.seller_id,
        expectedVersion: settings.version,
        patch,
        idempotencyKey: `${formId}-${settings.version}-${hashOf(patch)}`,
      });
      setResult({ tone: "success", text: t("saved") });
      toast({ message: t("saved"), tone: "success" });
    } catch (err) {
      setResult({ tone: "error", text: t(`errors.${mapDeliveryError(err)}` as never) });
    }
  };

  const cap = settings.self_fee_cap_paise;
  // A time field's focus sits in its inner hour/minute parts, where :focus-visible does not reach the field itself in
  // Chromium: show the ring on :focus. Its small clock button is hidden: it takes a Tab stop that shows no ring
  // at all; typing works with the keyboard and a phone opens its own time picker on tap.
  const timeClass =
    "h-12 w-full min-w-0 focus:outline-2 focus:outline-offset-2 focus:outline-ring focus:ring-2 focus:ring-ring [&::-webkit-calendar-picker-indicator]:hidden";
  const areaCount = settings.zones.length;
  // One read-only notice at the top of the page (backlog seller-onboarding-settings-23): when both the settings and the
  // pickup address are closed for changes, one sentence covers both and the address card does not repeat it.
  const addressReadOnly = address.data ? !address.data.can_edit : false;
  return (
    <div className={cn("space-y-5", dirty && !readOnly && "pb-24")}>
      {readOnly ? (
        <Alert variant="info">{addressReadOnly ? t("readOnlyBoth") : t("readOnly")}</Alert>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill on={selfOn}>
          {t("summary.selfDelivery")}: {selfOn ? t("summary.on") : t("summary.off")}
        </StatusPill>
        <StatusPill on={pickupOn}>
          {t("summary.storePickup")}: {pickupOn ? t("summary.on") : t("summary.off")}
        </StatusPill>
        <StatusPill on={areaCount > 0}>{t("summary.areas", { count: areaCount })}</StatusPill>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 lg:col-span-7">
          <form
            ref={formRef}
            id={formDomId}
            onSubmit={(e) => void submit(e)}
            noValidate
            className="space-y-4"
          >
            <Card className="space-y-3 rounded-2xl p-5">
              <Checkbox
                label={<span className="font-medium">{t("self.toggle")}</span>}
                hint={t("self.hint")}
                checked={selfOn}
                disabled={readOnly}
                onChange={(e) => setSelfOn(e.target.checked)}
              />
              {selfOn ? (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field
                      label={t("self.fee")}
                      required
                      hint={
                        cap !== null
                          ? t("self.capHint", { cap: formatPaise(cap, locale) })
                          : t("self.feeHint")
                      }
                      {...(fieldError.fee ? { error: t("errors.feeRequired") } : {})}
                    >
                      {(control) => (
                        <MoneyInput
                          size="lg"
                          disabled={readOnly}
                          {...control}
                          valuePaise={feePaise}
                          onValuePaiseChange={setFeePaise}
                        />
                      )}
                    </Field>
                    <Field
                      label={t("self.freeAbove")}
                      optionalLabel={t("optional")}
                      hint={t("self.freeAboveHint")}
                    >
                      {(control) => (
                        <MoneyInput
                          size="lg"
                          disabled={readOnly}
                          {...control}
                          valuePaise={freePaise}
                          onValuePaiseChange={setFreePaise}
                        />
                      )}
                    </Field>
                  </div>
                  {settings.zone_count === 0 ? (
                    <Alert variant="info">{t("self.noZone")}</Alert>
                  ) : null}
                </div>
              ) : null}
            </Card>

            <Card className="space-y-3 rounded-2xl p-5">
              <Checkbox
                label={<span className="font-medium">{t("pickup.toggle")}</span>}
                hint={t("pickup.hint")}
                checked={pickupOn}
                disabled={readOnly}
                onChange={(e) => setPickupOn(e.target.checked)}
              />
              {pickupOn ? (
                <fieldset
                  className="space-y-2 border-t border-border pt-3"
                  aria-invalid={fieldError.hours ? true : undefined}
                  aria-describedby={fieldError.hours ? `${formDomId}-hours-error` : undefined}
                >
                  <legend className="text-sm font-medium">{t("pickup.hours")}</legend>
                  {DAYS.map((d) => (
                    <div
                      key={d}
                      className={cn(
                        "space-y-1 rounded-lg px-2 py-1",
                        days[d].open ? "bg-secondary/30" : undefined,
                      )}
                    >
                      <Checkbox
                        label={t(`days.${d}`)}
                        checked={days[d].open}
                        disabled={readOnly}
                        onChange={(e) =>
                          setDays({ ...days, [d]: { ...days[d], open: e.target.checked } })
                        }
                      />
                      {days[d].open ? (
                        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pl-8">
                          <Input
                            type="time"
                            aria-label={`${t(`days.${d}`)} ${t("pickup.from")}`}
                            className={timeClass}
                            value={days[d].from}
                            disabled={readOnly}
                            aria-invalid={fieldError.hours ? true : undefined}
                            onChange={(e) =>
                              setDays({ ...days, [d]: { ...days[d], from: e.target.value } })
                            }
                          />
                          <span aria-hidden="true">–</span>
                          <Input
                            type="time"
                            aria-label={`${t(`days.${d}`)} ${t("pickup.to")}`}
                            className={timeClass}
                            value={days[d].to}
                            disabled={readOnly}
                            onChange={(e) =>
                              setDays({ ...days, [d]: { ...days[d], to: e.target.value } })
                            }
                          />
                        </div>
                      ) : (
                        <p className="pl-8 text-sm text-muted-foreground">{t("pickup.closed")}</p>
                      )}
                    </div>
                  ))}
                  {fieldError.hours ? (
                    <FieldErrorRow id={`${formDomId}-hours-error`}>
                      {t("errors.hours")}
                    </FieldErrorRow>
                  ) : null}
                </fieldset>
              ) : null}
            </Card>

            <Card className="space-y-3 rounded-2xl p-5">
              <h2 className="font-medium">{t("timing.title")}</h2>
              <p className="text-sm text-muted-foreground">{t("timing.hint")}</p>
              <Field label={t("timing.cutoff")} hint={t("timing.cutoffHint")}>
                {(control) => (
                  <div className="flex items-center gap-2">
                    <Input
                      type="time"
                      {...control}
                      className={`${timeClass} w-40`}
                      value={cutoff}
                      disabled={readOnly}
                      onChange={(e) => setCutoff(e.target.value)}
                    />
                    {cutoff !== "" && !readOnly ? (
                      <Button type="button" variant="ghost" onClick={() => setCutoff("")}>
                        {t("timing.clear")}
                      </Button>
                    ) : null}
                  </div>
                )}
              </Field>
              <fieldset
                className="space-y-3"
                aria-invalid={fieldError.slots ? true : undefined}
                aria-describedby={fieldError.slots ? `${formDomId}-slots-error` : undefined}
              >
                <legend className="text-sm font-medium">{t("timing.slots")}</legend>
                {slots.map((s, i) => (
                  <div
                    key={i}
                    className="space-y-2 rounded-xl border border-border/70 bg-secondary/30 p-3"
                  >
                    <Input
                      aria-label={t("timing.slotLabel", { n: i + 1 })}
                      placeholder={t("timing.slotLabel", { n: i + 1 })}
                      className="h-12"
                      value={s.label}
                      maxLength={40}
                      disabled={readOnly}
                      aria-invalid={fieldError.slots && s.label.trim() === "" ? true : undefined}
                      onChange={(e) =>
                        setSlots(
                          slots.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                        )
                      }
                    />
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                      <Input
                        type="time"
                        aria-label={t("timing.slotFrom", { n: i + 1 })}
                        className={timeClass}
                        value={s.from}
                        disabled={readOnly}
                        onChange={(e) =>
                          setSlots(
                            slots.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)),
                          )
                        }
                      />
                      <span aria-hidden="true">–</span>
                      <Input
                        type="time"
                        aria-label={t("timing.slotTo", { n: i + 1 })}
                        className={timeClass}
                        value={s.to}
                        disabled={readOnly}
                        onChange={(e) =>
                          setSlots(
                            slots.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)),
                          )
                        }
                      />
                    </div>
                    {!readOnly ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setSlots(slots.filter((_, j) => j !== i))}
                      >
                        {t("timing.removeSlot", { n: i + 1 })}
                      </Button>
                    ) : null}
                  </div>
                ))}
                {fieldError.slots ? (
                  <FieldErrorRow id={`${formDomId}-slots-error`}>
                    {t("timing.slotsInvalid")}
                  </FieldErrorRow>
                ) : null}
                {!readOnly && slots.length < 6 ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSlots([...slots, { label: "", from: "09:00", to: "13:00" }])}
                  >
                    {t("timing.addSlot")}
                  </Button>
                ) : null}
              </fieldset>
            </Card>
          </form>

          {!readOnly ? (
            <div className="space-y-2">
              {/* The result sits right by the button that was pressed (wave 1 T1). */}
              <FormMessage tone={result?.tone ?? "success"}>{result?.text ?? null}</FormMessage>
              {dirty || save.isPending ? (
                // Sticky save bar: only while the form has changes. It sits above the phone's bottom bar, and the
                // page keeps room under the last field (pb-24), so it never covers it. A plain button in the tab
                // order after the form.
                <div
                  data-testid="delivery-save-bar"
                  className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 -mx-4 border-t border-border bg-background/95 p-4 backdrop-blur md:bottom-0 md:mx-0 md:rounded-2xl md:border"
                >
                  <Button
                    type="submit"
                    form={formDomId}
                    size="lg"
                    className="w-full"
                    disabled={save.isPending}
                  >
                    {save.isPending ? t("saving") : t("save")}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* The zone forms and the pickup address form are forms of their own, so they sit outside the
            settings form (a form cannot contain a form) in their own column. The page reads the address
            once and hands the query in, so one skeleton covers the page. */}
        <div className="space-y-4 lg:col-span-5">
          <PickupAddressCard query={address} readOnlyNoteAbove={readOnly && addressReadOnly} />
          <ZonesCard settings={settings} />
        </div>
      </div>
    </div>
  );
}

/** Same rules as the server: a label, an end after the start, no overlap. */
function slotsInvalid(slots: Slot[]): boolean {
  if (slots.some((s) => s.label.trim().length === 0 || !s.from || !s.to || s.to <= s.from))
    return true;
  const sorted = [...slots].sort((a, b) => a.from.localeCompare(b.from));
  return sorted.some((s, i) => i > 0 && s.from < sorted[i - 1]!.to);
}

/** What the server stores for pickup_hours, as the form builds it: every day present, closed days null. */
function normalise(hours: DeliverySettings["pickup_hours"]): PickupHours {
  const out: PickupHours = {};
  for (const d of DAYS) out[d] = hours?.[d] ?? null;
  return out;
}

/** /settings/delivery: SELF and PICKUP on or off, the flat SELF fee, pickup hours. Skeleton, error and not-found states first. */
export function DeliverySettingsPage() {
  const t = useTranslations("delivery");
  const q = useDeliverySettings();
  // Read the pickup address here too, so one skeleton covers both cards and the page does not jump when the
  // address card arrives after the settings (layout shift); the card reads the same cached query.
  const address = usePickupAddress();
  const pending = q.isPending || address.isPending;
  const showSkeleton = useDelayed(pending);
  if (q.isError) {
    return (
      <ErrorState
        title={t("loadError")}
        hint={t("loadErrorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (pending) {
    return (
      <div className="space-y-4" aria-busy="true">
        {showSkeleton ? (
          <>
            <Skeleton className="h-[42rem] w-full" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-64 w-full" />
          </>
        ) : (
          <div className="h-[42rem]" />
        )}
      </div>
    );
  }
  return <Form settings={q.data} address={address} />;
}
