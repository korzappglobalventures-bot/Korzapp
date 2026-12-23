import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, cn, EmptyState, Field, Input, Skeleton, useDelayed } from "@korza/ui";
import { useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { PickupAddressCard } from "../pickup-address/pickup-address-card";
import { hashOf, paiseToRupees, rupeesToPaise } from "../products/errors";
import { mapDeliveryError, type DeliveryErrorKey } from "./errors";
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

function Form({ settings }: { settings: DeliverySettings }) {
  const t = useTranslations("delivery");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const save = useSaveDeliverySettings();
  const [formId] = useState(() => crypto.randomUUID());
  const formDomId = `delivery-settings-${formId}`;
  const [selfOn, setSelfOn] = useState(settings.self_enabled);
  const [fee, setFee] = useState(
    settings.self_fee_paise !== null ? paiseToRupees(settings.self_fee_paise) : "",
  );
  const [freeAbove, setFreeAbove] = useState(
    settings.self_free_above_paise !== null ? paiseToRupees(settings.self_free_above_paise) : "",
  );
  const [pickupOn, setPickupOn] = useState(settings.pickup_enabled);
  const [days, setDays] = useState(initialDays(settings.pickup_hours));
  const [cutoff, setCutoff] = useState(settings.cutoff_time ?? "");
  const [slots, setSlots] = useState<Slot[]>(settings.slots ?? []);
  const [error, setError] = useState<DeliveryErrorKey | null>(null);
  const [fieldError, setFieldError] = useState<{
    fee?: boolean;
    free?: boolean;
    hours?: boolean;
    slots?: boolean;
  }>({});
  const [done, setDone] = useState(false);
  const readOnly = !settings.can_edit;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);
    const feePaise = fee.trim() === "" ? null : rupeesToPaise(fee);
    const freePaise = freeAbove.trim() === "" ? null : rupeesToPaise(freeAbove);
    const hours: PickupHours = {};
    for (const d of DAYS)
      hours[d] = days[d].open ? { open: days[d].from, close: days[d].to } : null;
    const openDays = DAYS.filter((d) => days[d].open);
    const bad = {
      fee: (fee.trim() !== "" && feePaise === null) || (selfOn && feePaise === null),
      free: freeAbove.trim() !== "" && freePaise === null,
      hours:
        pickupOn &&
        (openDays.length === 0 ||
          openDays.some((d) => !days[d].from || !days[d].to || days[d].to <= days[d].from)),
    };
    const slotsBad = slotsInvalid(slots);
    setFieldError({ ...bad, ...(slotsBad ? { slots: true } : {}) });
    if (bad.fee || bad.free || bad.hours || slotsBad) return;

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
    if (Object.keys(patch).length === 0) {
      setDone(true);
      return;
    }
    try {
      await save.mutateAsync({
        sellerId: settings.seller_id,
        expectedVersion: settings.version,
        patch,
        idempotencyKey: `${formId}-${settings.version}-${hashOf(patch)}`,
      });
      setDone(true);
    } catch (err) {
      setError(mapDeliveryError(err));
    }
  };

  const cap = settings.self_fee_cap_paise;
  const areaCount = settings.zones.length;
  return (
    <div className="space-y-5">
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
          <form id={formDomId} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
            {readOnly ? <Alert variant="info">{t("readOnly")}</Alert> : null}
            {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
            {done ? <Alert variant="success">{t("saved")}</Alert> : null}

            <Card className="space-y-3 rounded-2xl p-5">
              <label className="flex min-h-12 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  checked={selfOn}
                  disabled={readOnly}
                  onChange={(e) => setSelfOn(e.target.checked)}
                />
                <span className="font-medium">{t("self.toggle")}</span>
              </label>
              <p className="text-sm text-muted-foreground">{t("self.hint")}</p>
              {selfOn ? (
                <div className="space-y-3 border-t border-border pt-3">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field
                      label={t("self.fee")}
                      hint={
                        cap !== null
                          ? t("self.capHint", { cap: formatPaise(cap, locale) })
                          : t("self.feeHint")
                      }
                      {...(fieldError.fee ? { error: t("errors.invalid") } : {})}
                    >
                      {(control) => (
                        <Input
                          size="lg"
                          inputMode="decimal"
                          disabled={readOnly}
                          {...control}
                          value={fee}
                          onChange={(e) => setFee(e.target.value)}
                        />
                      )}
                    </Field>
                    <Field
                      label={t("self.freeAbove")}
                      hint={t("self.freeAboveHint")}
                      {...(fieldError.free ? { error: t("errors.invalid") } : {})}
                    >
                      {(control) => (
                        <Input
                          size="lg"
                          inputMode="decimal"
                          disabled={readOnly}
                          {...control}
                          value={freeAbove}
                          onChange={(e) => setFreeAbove(e.target.value)}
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
              <label className="flex min-h-12 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  checked={pickupOn}
                  disabled={readOnly}
                  onChange={(e) => setPickupOn(e.target.checked)}
                />
                <span className="font-medium">{t("pickup.toggle")}</span>
              </label>
              <p className="text-sm text-muted-foreground">{t("pickup.hint")}</p>
              {pickupOn ? (
                <fieldset className="space-y-2 border-t border-border pt-3">
                  <legend className="text-sm font-medium">{t("pickup.hours")}</legend>
                  {fieldError.hours ? <Alert variant="error">{t("errors.hours")}</Alert> : null}
                  {DAYS.map((d) => (
                    <div
                      key={d}
                      className={cn(
                        "flex min-h-12 flex-wrap items-center gap-2 rounded-lg px-2",
                        days[d].open ? "bg-secondary/30" : undefined,
                      )}
                    >
                      <label className="flex min-h-12 w-28 items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                          checked={days[d].open}
                          disabled={readOnly}
                          onChange={(e) =>
                            setDays({ ...days, [d]: { ...days[d], open: e.target.checked } })
                          }
                        />
                        <span>{t(`days.${d}`)}</span>
                      </label>
                      {days[d].open ? (
                        <>
                          <input
                            type="time"
                            aria-label={`${t(`days.${d}`)} ${t("pickup.from")}`}
                            className="h-12 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            value={days[d].from}
                            disabled={readOnly}
                            onChange={(e) =>
                              setDays({ ...days, [d]: { ...days[d], from: e.target.value } })
                            }
                          />
                          <span aria-hidden="true">–</span>
                          <input
                            type="time"
                            aria-label={`${t(`days.${d}`)} ${t("pickup.to")}`}
                            className="h-12 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            value={days[d].to}
                            disabled={readOnly}
                            onChange={(e) =>
                              setDays({ ...days, [d]: { ...days[d], to: e.target.value } })
                            }
                          />
                        </>
                      ) : (
                        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                          {t("pickup.closed")}
                        </span>
                      )}
                    </div>
                  ))}
                </fieldset>
              ) : null}
            </Card>

            <Card className="space-y-3 rounded-2xl p-5">
              <h2 className="font-medium">{t("timing.title")}</h2>
              <p className="text-sm text-muted-foreground">{t("timing.hint")}</p>
              <label className="flex flex-wrap items-center gap-2">
                <span className="w-40">{t("timing.cutoff")}</span>
                <input
                  type="time"
                  aria-label={t("timing.cutoff")}
                  className="h-12 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  value={cutoff}
                  disabled={readOnly}
                  onChange={(e) => setCutoff(e.target.value)}
                />
                {cutoff !== "" && !readOnly ? (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setCutoff("")}>
                    {t("timing.clear")}
                  </Button>
                ) : null}
              </label>
              <p className="text-sm text-muted-foreground">{t("timing.cutoffHint")}</p>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t("timing.slots")}</legend>
                {fieldError.slots ? (
                  <Alert variant="error">{t("timing.slotsInvalid")}</Alert>
                ) : null}
                {slots.map((s, i) => (
                  <div
                    key={i}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-secondary/30 p-3"
                  >
                    <input
                      aria-label={t("timing.slotLabel", { n: i + 1 })}
                      className="h-12 w-36 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      value={s.label}
                      maxLength={40}
                      disabled={readOnly}
                      onChange={(e) =>
                        setSlots(
                          slots.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)),
                        )
                      }
                    />
                    <input
                      type="time"
                      aria-label={t("timing.slotFrom", { n: i + 1 })}
                      className="h-12 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      value={s.from}
                      disabled={readOnly}
                      onChange={(e) =>
                        setSlots(
                          slots.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)),
                        )
                      }
                    />
                    <span aria-hidden="true">–</span>
                    <input
                      type="time"
                      aria-label={t("timing.slotTo", { n: i + 1 })}
                      className="h-12 rounded-md border border-border bg-background px-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      value={s.to}
                      disabled={readOnly}
                      onChange={(e) =>
                        setSlots(slots.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))
                      }
                    />
                    {!readOnly ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setSlots(slots.filter((_, j) => j !== i))}
                      >
                        {t("timing.removeSlot", { n: i + 1 })}
                      </Button>
                    ) : null}
                  </div>
                ))}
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
            <Button
              type="submit"
              form={formDomId}
              size="lg"
              className="w-full"
              disabled={save.isPending}
            >
              {save.isPending ? t("saving") : t("save")}
            </Button>
          ) : null}
        </div>

        {/* The zone forms and the pickup address form are forms of their own, so they sit outside the
            settings form (a form cannot contain a form) in their own column. */}
        <div className="space-y-4 lg:col-span-5">
          <PickupAddressCard />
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
  const showSkeleton = useDelayed(q.isPending);
  if (q.isError) {
    return (
      <EmptyState
        role="alert"
        title={t("loadError")}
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
    return showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    ) : null;
  }
  return <Form settings={q.data} />;
}
