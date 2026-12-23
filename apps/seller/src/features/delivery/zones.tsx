import { formatPaise } from "@korza/shared";
import { Alert, Button, Card, Field, Input } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hashOf, paiseToRupees, rupeesToPaise } from "../products/errors";
import { mapDeliveryError, type DeliveryErrorKey } from "./errors";
import { useDeleteZone, useUpsertZone } from "./hooks";
import type { DeliverySettings, Zone } from "./schema";

/** Pincodes typed with commas, spaces or new lines. Returns null when any entry is not a six digit pincode. */
export function parsePincodes(text: string): string[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 50) return null;
  if (parts.some((p) => !/^[1-9][0-9]{5}$/.test(p))) return null;
  return [...new Set(parts)];
}

function ZoneForm({
  settings,
  zone,
  onClose,
}: {
  settings: DeliverySettings;
  zone: Zone | null;
  onClose: () => void;
}) {
  const t = useTranslations("delivery");
  const upsert = useUpsertZone();
  const [formId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(zone?.name ?? "");
  const [pins, setPins] = useState(zone?.pincodes.join(", ") ?? "");
  const [fee, setFee] = useState(zone?.fee_paise != null ? paiseToRupees(zone.fee_paise) : "");
  const [active, setActive] = useState(zone?.active ?? true);
  const [bad, setBad] = useState<{ name?: boolean; pins?: boolean; fee?: boolean }>({});
  const [error, setError] = useState<DeliveryErrorKey | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const pincodes = parsePincodes(pins);
    const feePaise = fee.trim() === "" ? null : rupeesToPaise(fee);
    const next = {
      name: name.trim().length < 2 || name.trim().length > 60,
      pins: pincodes === null,
      fee: fee.trim() !== "" && feePaise === null,
    };
    setBad({
      ...(next.name ? { name: true } : {}),
      ...(next.pins ? { pins: true } : {}),
      ...(next.fee ? { fee: true } : {}),
    });
    if (next.name || next.pins || next.fee || pincodes === null) return;
    const args = {
      sellerId: settings.seller_id,
      zoneId: zone?.id ?? null,
      name: name.trim(),
      pincodes,
      feePaise,
      active,
    };
    try {
      await upsert.mutateAsync({
        ...args,
        idempotencyKey: `${formId}-${hashOf(args)}`,
      });
      onClose();
    } catch (err) {
      setError(mapDeliveryError(err));
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="space-y-3 rounded-md border p-3">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <Field label={t("zones.name")} {...(bad.name ? { error: t("zones.nameInvalid") } : {})}>
        {(control) => (
          <Input size="lg" {...control} value={name} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      <Field
        label={t("zones.pincodes")}
        hint={t("zones.pincodesHint")}
        {...(bad.pins ? { error: t("zones.pincodesInvalid") } : {})}
      >
        {(control) => (
          <Input size="lg" {...control} value={pins} onChange={(e) => setPins(e.target.value)} />
        )}
      </Field>
      <Field
        label={t("zones.fee")}
        hint={
          settings.self_fee_cap_paise !== null
            ? t("self.capHint", { cap: formatPaise(settings.self_fee_cap_paise, "en") })
            : t("zones.feeHint")
        }
        {...(bad.fee ? { error: t("errors.invalid") } : {})}
      >
        {(control) => (
          <Input
            size="lg"
            inputMode="decimal"
            {...control}
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        )}
      </Field>
      <label className="flex min-h-12 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        <span>{t("zones.active")}</span>
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="lg" disabled={upsert.isPending}>
          {upsert.isPending ? t("saving") : t("zones.save")}
        </Button>
        <Button type="button" size="lg" variant="outline" onClick={onClose}>
          {t("zones.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Own-delivery areas as lists of pincodes (migration 0082). Each change is saved at once, apart from the settings form. */
export function ZonesCard({ settings }: { settings: DeliverySettings }) {
  const t = useTranslations("delivery");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const del = useDeleteZone();
  const [editing, setEditing] = useState<Zone | "new" | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<DeliveryErrorKey | null>(null);
  const readOnly = !settings.can_edit;

  const remove = async (zone: Zone) => {
    setError(null);
    try {
      await del.mutateAsync({
        sellerId: settings.seller_id,
        zoneId: zone.id,
        idempotencyKey: `del-${zone.id}`,
      });
      setConfirming(null);
    } catch (err) {
      setError(mapDeliveryError(err));
    }
  };

  return (
    <Card className="space-y-3 rounded-2xl p-5">
      <h2 className="font-medium">{t("zones.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("zones.hint")}</p>
      {settings.fee_cap_is_tbd ? <Alert variant="info">{t("zones.capTbd")}</Alert> : null}
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      {settings.zones.length === 0 && editing === null ? (
        <p className="text-sm text-muted-foreground">{t("zones.empty")}</p>
      ) : null}
      <ul className="space-y-2">
        {settings.zones.map((z) =>
          editing !== null && editing !== "new" && editing.id === z.id ? (
            <li key={z.id}>
              <ZoneForm settings={settings} zone={z} onClose={() => setEditing(null)} />
            </li>
          ) : (
            <li key={z.id} className="rounded-xl border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {z.name}
                  {z.active ? null : (
                    <span className="ml-2 text-sm text-muted-foreground">
                      {t("zones.inactive")}
                    </span>
                  )}
                </p>
                <p className="text-sm">
                  {z.fee_paise === null ? t("zones.defaultFee") : formatPaise(z.fee_paise, locale)}
                </p>
              </div>
              <p className="text-sm text-muted-foreground">{z.pincodes.join(", ")}</p>
              {!readOnly ? (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(z)}>
                    {t("zones.edit")}
                  </Button>
                  {confirming === z.id ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={del.isPending}
                      onClick={() => void remove(z)}
                    >
                      {t("zones.confirmDelete")}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setConfirming(z.id)}>
                      {t("zones.delete")}
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          ),
        )}
      </ul>
      {editing === "new" ? (
        <ZoneForm settings={settings} zone={null} onClose={() => setEditing(null)} />
      ) : !readOnly && editing === null ? (
        <Button type="button" size="lg" variant="outline" onClick={() => setEditing("new")}>
          {t("zones.add")}
        </Button>
      ) : null}
    </Card>
  );
}
