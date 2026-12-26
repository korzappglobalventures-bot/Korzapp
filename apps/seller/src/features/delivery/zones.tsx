import { formatPaise } from "@korza/shared";
import {
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  Field,
  FormMessage,
  Input,
  MoneyInput,
  focusFirstInvalid,
} from "@korza/ui";
import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { hashOf } from "../products/errors";
import { useSellerToast } from "../shell/seller-page";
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
  const locale = useLocale() === "hi" ? "hi" : "en";
  const upsert = useUpsertZone();
  const { toast } = useSellerToast();
  const formRef = useRef<HTMLFormElement>(null);
  const [formId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(zone?.name ?? "");
  const [pins, setPins] = useState(zone?.pincodes.join(", ") ?? "");
  const [feePaise, setFeePaise] = useState<number | null>(zone?.fee_paise ?? null);
  const [active, setActive] = useState(zone?.active ?? true);
  const [bad, setBad] = useState<{ name?: boolean; pins?: boolean }>({});
  const [error, setError] = useState<DeliveryErrorKey | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const pincodes = parsePincodes(pins);
    const next = {
      name: name.trim().length < 2 || name.trim().length > 60,
      pins: pincodes === null,
    };
    setBad({
      ...(next.name ? { name: true } : {}),
      ...(next.pins ? { pins: true } : {}),
    });
    if (next.name || next.pins || pincodes === null) {
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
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
      toast({ message: t("zones.saved"), tone: "success" });
      onClose();
    } catch (err) {
      setError(mapDeliveryError(err));
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={(e) => void submit(e)}
      noValidate
      className="space-y-3 rounded-md border p-3"
    >
      <Field
        label={t("zones.name")}
        required
        {...(bad.name ? { error: t("zones.nameInvalid") } : {})}
      >
        {(control) => (
          <Input size="lg" {...control} value={name} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
      <Field
        label={t("zones.pincodes")}
        required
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
            ? t("self.capHint", { cap: formatPaise(settings.self_fee_cap_paise, locale) })
            : t("zones.feeHint")
        }
        optionalLabel={t("optional")}
      >
        {(control) => (
          <MoneyInput
            size="lg"
            {...control}
            valuePaise={feePaise}
            onValuePaiseChange={setFeePaise}
          />
        )}
      </Field>
      <Checkbox
        label={t("zones.active")}
        checked={active}
        onChange={(e) => setActive(e.target.checked)}
      />
      <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" size="lg" disabled={upsert.isPending}>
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
  const upsert = useUpsertZone();
  const { toast } = useSellerToast();
  const [editing, setEditing] = useState<Zone | "new" | null>(null);
  const [error, setError] = useState<DeliveryErrorKey | null>(null);
  const readOnly = !settings.can_edit;

  // Returns the promise so the dialog stays open and busy until the delete settles, and stays open on failure.
  const remove = async (zone: Zone) => {
    setError(null);
    try {
      await del.mutateAsync({
        sellerId: settings.seller_id,
        zoneId: zone.id,
        idempotencyKey: `del-${zone.id}`,
      });
      toast({
        message: t("zones.deleted"),
        tone: "success",
        duration: 8000,
        action: {
          label: t("zones.undo"),
          // A zone has no restore call: the same area is created again (a new id, same name, pincodes, fee and state).
          onClick: () => {
            const args = {
              sellerId: settings.seller_id,
              zoneId: null,
              name: zone.name,
              pincodes: zone.pincodes,
              feePaise: zone.fee_paise,
              active: zone.active,
            };
            upsert
              .mutateAsync({ ...args, idempotencyKey: `undo-${zone.id}` })
              .then(() => toast({ message: t("zones.restored"), tone: "success" }))
              .catch(() => toast({ message: t("zones.undoFailed"), tone: "error" }));
          },
        },
      });
    } catch (err) {
      setError(mapDeliveryError(err));
      throw err;
    }
  };

  return (
    <Card className="space-y-3 rounded-2xl p-5">
      <h2 className="font-medium">{t("zones.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("zones.hint")}</p>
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
                  {z.fee_paise !== null
                    ? formatPaise(z.fee_paise, locale)
                    : settings.self_fee_paise !== null
                      ? t("zones.defaultFeeAmount", {
                          fee: formatPaise(settings.self_fee_paise, locale),
                        })
                      : t("zones.defaultFee")}
                </p>
              </div>
              <p className="text-sm text-muted-foreground">{z.pincodes.join(", ")}</p>
              {!readOnly ? (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setEditing(z)}>
                    {t("zones.edit")}
                  </Button>
                  <ConfirmDialog
                    trigger={
                      <Button size="sm" variant="outline" onClick={() => setError(null)}>
                        {t("zones.delete")}
                      </Button>
                    }
                    title={t("zones.confirmTitle", { name: z.name })}
                    description={t("zones.confirmBody")}
                    confirmLabel={t("zones.confirmDelete")}
                    pendingLabel={t("zones.deleting")}
                    cancelLabel={t("zones.keep")}
                    tone="destructive"
                    onConfirm={() => remove(z)}
                    error={error ? t(`errors.${error}` as never) : null}
                  />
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
