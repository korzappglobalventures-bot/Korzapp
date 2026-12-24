import {
  Alert,
  Button,
  ConfirmDialog,
  DigitsInput,
  Field,
  Input,
  Select,
  Skeleton,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { GST_STATES } from "@korza/shared";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { isForbidden } from "../shell/admin-page";
import {
  REASON_MAX,
  REASON_MIN,
  blockKey,
  mapOverrideError,
  useApplyOverride,
  useOverrideOptions,
  type OverrideOptions,
} from "./overrides";
import type { AdminOrderDetail } from "./schema";

/** The reason box shared by the three actions: required, 10 to 500 characters (the same limits the server enforces). */
function ReasonField({
  value,
  onChange,
  showError,
}: {
  value: string;
  onChange: (v: string) => void;
  showError: boolean;
}) {
  const t = useTranslations("adminWave3Ops");
  const short = value.trim().length < REASON_MIN;
  return (
    <Field
      label={t("overrides.reasonLabel")}
      hint={t("overrides.reasonHint", { min: REASON_MIN })}
      error={showError && short ? t("overrides.reasonShort", { min: REASON_MIN }) : undefined}
      required
    >
      {(c) => (
        <Textarea
          {...c}
          value={value}
          maxLength={REASON_MAX}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/** One confirmation: opens from a button, asks for the reason (and any fields), shows the server's refusal in plain words. */
function OverrideDialog({
  trigger,
  title,
  description,
  confirmLabel,
  destructive,
  error,
  pending,
  fields,
  fieldsValid = true,
  onSubmit,
  onReset,
}: {
  trigger: ReactNode;
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  error: unknown;
  pending: boolean;
  fields?: ReactNode;
  fieldsValid?: boolean;
  onSubmit: (reason: string) => Promise<unknown>;
  onReset?: () => void;
}) {
  const t = useTranslations("adminWave3Ops");
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const bad = reason.trim().length < REASON_MIN || !fieldsValid;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setReason("");
          setShowError(false);
          onReset?.();
        }
      }}
      trigger={trigger}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      pendingLabel={t("overrides.working")}
      cancelLabel={t("overrides.goBack")}
      tone={destructive ? "destructive" : "default"}
      pending={pending}
      error={error ? t(`overrides.errors.${mapOverrideError(error)}`) : null}
      onConfirm={() => {
        if (bad) {
          setShowError(true);
          return Promise.reject(new Error("invalid_input_local"));
        }
        return onSubmit(reason.trim());
      }}
    >
      {fields}
      <ReasonField value={reason} onChange={setReason} showError={showError} />
    </ConfirmDialog>
  );
}

function AddressFields({
  draft,
  setDraft,
  state,
}: {
  draft: Record<string, string>;
  setDraft: (d: Record<string, string>) => void;
  state: string;
}) {
  const t = useTranslations("adminWave3Ops");
  const set = (k: string) => (v: string) => setDraft({ ...draft, [k]: v });
  return (
    <div className="space-y-3">
      <Field label={t("overrides.address.line1")} required>
        {(c) => (
          <Input
            {...c}
            value={draft.line1 ?? ""}
            maxLength={200}
            onChange={(e) => set("line1")(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("overrides.address.line2")}>
        {(c) => (
          <Input
            {...c}
            value={draft.line2 ?? ""}
            maxLength={200}
            onChange={(e) => set("line2")(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("overrides.address.landmark")}>
        {(c) => (
          <Input
            {...c}
            value={draft.landmark ?? ""}
            maxLength={200}
            onChange={(e) => set("landmark")(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("overrides.address.city")} required>
        {(c) => (
          <Input
            {...c}
            value={draft.city ?? ""}
            maxLength={200}
            onChange={(e) => set("city")(e.target.value)}
          />
        )}
      </Field>
      <Field label={t("overrides.address.pincode")} required>
        {(c) => (
          <DigitsInput
            {...c}
            value={draft.pincode ?? ""}
            maxDigits={6}
            onValueChange={set("pincode")}
          />
        )}
      </Field>
      <p className="text-sm text-muted-foreground">
        {t("overrides.address.stateFixed", { state })}
      </p>
    </div>
  );
}

function ModeChange({
  shipment,
  orderId,
  sellerName,
}: {
  shipment: OverrideOptions["shipments"][number];
  orderId: string;
  sellerName: string;
}) {
  const t = useTranslations("adminWave3Ops");
  const to = useTranslations("orders");
  const apply = useApplyOverride(orderId);
  const [mode, setMode] = useState<string>(shipment.allowed_modes[0] ?? "PICKUP");
  const modeLabel = (m: string) => to(`admin.detail.deliveryMode.${m}` as never);
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2 text-sm">
      <div>
        <p>{sellerName}</p>
        <p className="text-muted-foreground">{modeLabel(shipment.delivery_mode)}</p>
        {!shipment.can_change_mode ? (
          <p className="text-muted-foreground">
            {t(`overrides.blocks.${blockKey(shipment.mode_block)}`)}
          </p>
        ) : null}
      </div>
      {shipment.can_change_mode ? (
        <OverrideDialog
          trigger={<Button variant="outline">{t("overrides.mode.button")}</Button>}
          title={t("overrides.mode.title")}
          description={t("overrides.mode.body")}
          confirmLabel={t("overrides.mode.confirm", { mode: modeLabel(mode) })}
          error={apply.error}
          pending={apply.isPending}
          onReset={() => apply.reset()}
          fields={
            <Field label={t("overrides.mode.newMode")}>
              {(c) => (
                <Select {...c} value={mode} onChange={(e) => setMode(e.target.value)}>
                  {shipment.allowed_modes.map((m) => (
                    <option key={m} value={m}>
                      {modeLabel(m)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          }
          onSubmit={(reason) =>
            apply.mutateAsync({
              kind: "mode",
              shipmentId: shipment.shipment_id,
              mode: mode as "SELF" | "PICKUP",
              reason,
            })
          }
        />
      ) : null}
    </li>
  );
}

function History({ options }: { options: OverrideOptions }) {
  const t = useTranslations("adminWave3Ops");
  const locale = useLocale() === "hi" ? "hi" : "en";
  if (options.history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("overrides.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {options.history.map((h) => {
        const kind = h.action.replace("orders.override.", "");
        const known = ["force_cancel", "fix_address", "change_delivery_mode"].includes(kind);
        return (
          <li key={h.id} className="rounded-md border border-border p-2 text-sm">
            <p>{known ? t(`overrides.history.${kind}` as never) : kind}</p>
            {h.reason ? <p>{t("overrides.historyReason", { reason: h.reason })}</p> : null}
            <p className="text-muted-foreground tabular-nums">
              {formatDateTime(h.at, locale)}
              {h.by_me ? ` · ${t("overrides.byYou")}` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Real order overrides for staff (migration 0240, C-243). Shown only to a person who holds `orders.override`: the options read refuses
 * everyone else, and that refusal hides the whole section. No status picker exists (no action writes a free status).
 */
export function OverridesPanel({ order }: { order: AdminOrderDetail }) {
  const t = useTranslations("adminWave3Ops");
  const q = useOverrideOptions(order.order_id);
  const apply = useApplyOverride(order.order_id);
  const [draft, setDraft] = useState<Record<string, string>>({});

  if (q.isPending) return <Skeleton className="h-16 w-full" />;
  if (q.isError) {
    if (isForbidden(q.error)) return null;
    return (
      <Alert variant="error">
        {t("overrides.loadFailed")}{" "}
        <Button variant="outline" onClick={() => void q.refetch()}>
          {t("overrides.retry")}
        </Button>
      </Alert>
    );
  }
  const o = q.data;
  const startDraft = () => ({
    line1: order.ship_to.line1,
    line2: order.ship_to.line2 ?? "",
    landmark: order.ship_to.landmark ?? "",
    city: order.ship_to.city,
    pincode: order.ship_to.pincode,
  });
  const current = Object.keys(draft).length ? draft : startDraft();
  const stateName = stateNameOf(order.ship_to.state_code);
  const changed = (): Record<string, string> => {
    const base = startDraft() as Record<string, string>;
    return Object.fromEntries(
      Object.entries(current).filter(([k, v]) => v.trim() !== (base[k] ?? "")),
    );
  };
  const addressValid =
    /^[1-9][0-9]{5}$/.test(current.pincode ?? "") &&
    (current.line1 ?? "").trim() !== "" &&
    (current.city ?? "").trim() !== "" &&
    Object.keys(changed()).length > 0;

  return (
    <section className="space-y-4" aria-label={t("overrides.heading")}>
      <h2 className="text-sm font-semibold text-muted-foreground">{t("overrides.heading")}</h2>
      <div className="flex flex-wrap gap-2">
        {o.can_fix_address ? (
          <OverrideDialog
            trigger={<Button variant="outline">{t("overrides.address.button")}</Button>}
            title={t("overrides.address.title")}
            description={t("overrides.address.body")}
            confirmLabel={t("overrides.address.confirm")}
            error={apply.error}
            pending={apply.isPending}
            onReset={() => {
              apply.reset();
              setDraft({});
            }}
            fields={<AddressFields draft={current} setDraft={setDraft} state={stateName} />}
            fieldsValid={addressValid}
            onSubmit={(reason) =>
              apply.mutateAsync({
                kind: "address",
                orderId: order.order_id,
                address: changed(),
                reason,
              })
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("overrides.address.button")}: {t(`overrides.blocks.${blockKey(o.address_block)}`)}
          </p>
        )}
        {o.can_force_cancel ? (
          <OverrideDialog
            trigger={
              <Button variant="outline" className="sm:ms-auto">
                {t("overrides.cancel.button")}
              </Button>
            }
            title={t("overrides.cancel.title")}
            description={t(
              order.payment_method === "prepaid" && order.status === "confirmed"
                ? "overrides.cancel.bodyPaid"
                : "overrides.cancel.body",
            )}
            confirmLabel={t("overrides.cancel.confirm")}
            destructive
            error={apply.error}
            pending={apply.isPending}
            onReset={() => apply.reset()}
            onSubmit={(reason) =>
              apply.mutateAsync({ kind: "cancel", orderId: order.order_id, reason })
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground sm:ms-auto">
            {t("overrides.cancel.button")}: {t(`overrides.blocks.${blockKey(o.cancel_block)}`)}
          </p>
        )}
      </div>
      {o.shipments.length > 0 ? (
        <ul className="space-y-2" aria-label={t("overrides.mode.listLabel")}>
          {o.shipments.map((s) => (
            <ModeChange
              key={s.shipment_id}
              shipment={s}
              orderId={order.order_id}
              sellerName={
                order.shipments.find((x) => x.shipment_id === s.shipment_id)?.seller_name ??
                t("overrides.unknownSeller")
              }
            />
          ))}
        </ul>
      ) : null}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-muted-foreground">
          {t("overrides.historyHeading")}
        </h3>
        <History options={o} />
      </section>
    </section>
  );
}

function stateNameOf(code: string): string {
  return GST_STATES.find((s) => s.code === code)?.name ?? code;
}
