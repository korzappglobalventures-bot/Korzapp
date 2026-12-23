import { GST_STATES, formatPaise, maskIndianMobile } from "@korza/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DigitsInput,
  Field,
  Input,
  NotFoundState,
  Select,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusChip,
  Textarea,
  buttonVariants,
  formatDate,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useOrderStatusLabel, useShipmentStatusLabel } from "../orders/hooks";
import { DeskForbidden, DeskLoadError, isForbidden } from "../shell/admin-page";
import { useAdminOrderDetail } from "./hooks";
import {
  OVERRIDE_DELIVERY_MODES,
  OVERRIDE_STATUSES,
  type DeliveryMode,
  type OverrideHistoryEntry,
  type OverrideStatus,
  type ShippingAddress,
} from "./override-options";
import type { AdminOrderDetail, AdminOrderDetailItem, AdminOrderDetailShipment } from "./schema";

/**
 * The override actions (force cancel, fix address, delivery mode, status) are HIDDEN (owner decision D9): they are a
 * preview that never calls the server (no override RPC exists, DBSCHEMA C-107), so a staff member could believe an
 * order was cancelled when nothing happened. The code stays so the panel can be switched on once real override RPCs
 * (with a stored reason and audit row) exist; until then nothing on screen offers it.
 */
const OVERRIDES_AVAILABLE = false;
const useDetailLocale = () => (useLocale() === "hi" ? "hi" : "en");
const stateName = (code: string) => GST_STATES.find((s) => s.code === code)?.name ?? code;

type OverrideFlow =
  | { kind: "force_cancel" }
  | { kind: "fix_address"; step: "form" | "confirm"; draft: ShippingAddress }
  | { kind: "override_delivery_mode"; step: "form" | "confirm"; draft: DeliveryMode }
  | { kind: "override_status"; step: "form" | "confirm"; draft: OverrideStatus };

/** Preview-only layer on top of the real order (DBSCHEMA C-107): applying an override here never
 * calls a RPC, it only changes what this screen shows. See override-options.ts. */
interface OverrideView {
  status: string | null;
  deliveryMode: DeliveryMode | null;
  address: ShippingAddress | null;
  history: OverrideHistoryEntry[];
}

const EMPTY_OVERRIDE_VIEW: OverrideView = {
  status: null,
  deliveryMode: null,
  address: null,
  history: [],
};

function addressFromShipTo(order: AdminOrderDetail): ShippingAddress {
  return {
    line1: order.ship_to.line1,
    line2: order.ship_to.line2 ?? "",
    city: order.ship_to.city,
    state: stateName(order.ship_to.state_code),
    pincode: order.ship_to.pincode,
  };
}

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function PriceRow({ label, amount }: { label: ReactNode; amount: number }) {
  const locale = useDetailLocale();
  return (
    <div className="flex items-center justify-between text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      {/* a round-off is signed (oms.order.round_off_paise); formatPaise takes no negative amount */}
      <dd className="tabular-nums">
        {amount < 0 ? `\u2212${formatPaise(-amount, locale)}` : formatPaise(amount, locale)}
      </dd>
    </div>
  );
}

function Items({ items }: { items: AdminOrderDetailItem[] }) {
  const t = useTranslations("orders");
  const locale = useDetailLocale();
  return (
    <ul className="space-y-2">
      {items.map((it, i) => (
        <li key={i} className="flex items-center justify-between gap-2 text-sm">
          <div>
            <p>{it.title}</p>
            <p className="text-muted-foreground">
              {t("admin.detail.itemQty", { qty: it.qty })}
              {" · "}
              {it.seller_name ?? t("admin.detail.unknownSeller")}
            </p>
          </div>
          <p className="tabular-nums">{formatPaise(it.line_total_paise, locale)}</p>
        </li>
      ))}
    </ul>
  );
}

function Shipments({ shipments }: { shipments: AdminOrderDetailShipment[] }) {
  const t = useTranslations("orders");
  const shipmentLabel = useShipmentStatusLabel();
  const locale = useDetailLocale();
  if (shipments.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("admin.detail.shipmentsEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {shipments.map((s) => (
        <li key={s.shipment_id} className="space-y-1 rounded-md border border-border p-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{s.seller_name ?? t("admin.detail.unknownSeller")}</span>
            <StatusChip machine="shipment" status={s.status} label={shipmentLabel(s.status)} />
          </div>
          <p className="text-muted-foreground">
            {t(`admin.detail.deliveryMode.${s.delivery_mode}` as never)}
            {s.payment_method === "cod" && s.cod_amount_paise > 0
              ? ` · ${t("admin.detail.codAmount", { amount: formatPaise(s.cod_amount_paise, locale) })}`
              : ""}
          </p>
          {s.slot ? (
            <p className="text-muted-foreground">
              {t("admin.detail.slotLine", {
                label: s.slot.label ?? "",
                day: formatDate(s.slot.day, locale),
                from: s.slot.from,
                to: s.slot.to,
              })}
            </p>
          ) : null}
          <p className="tabular-nums text-muted-foreground">
            {formatDateTime(s.created_at, locale)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function HistoryList({ history }: { history: OverrideHistoryEntry[] }) {
  const t = useTranslations("orders");
  const locale = useDetailLocale();
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("admin.detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p>{t("admin.detail.overrides.historyEntry", { summary: h.detail, reason: h.reason })}</p>
          <p className="text-muted-foreground tabular-nums">{formatDateTime(h.at, locale)}</p>
        </li>
      ))}
    </ul>
  );
}

/** The mandatory-reason confirmation shared by every override action (hidden while OVERRIDES_AVAILABLE is false). */
function ConfirmOverrideDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  onCancel,
  onConfirm,
  onCloseAutoFocus,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  /** Names the act ("Force cancel order"), never a bare "Confirm". */
  confirmLabel: string;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const t = useTranslations("orders");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          setReason("");
          setShowError(false);
        }
      }}
    >
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("admin.detail.overrides.reasonLabel")}
          hint={t("admin.detail.overrides.reasonHint")}
          error={showError ? t("admin.detail.overrides.reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">
          {t("admin.detail.overrides.makerCheckerNote")}
        </p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("admin.detail.overrides.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            onClick={(e) => {
              const trimmed = reason.trim();
              if (trimmed === "") {
                e.preventDefault();
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
              setReason("");
              setShowError(false);
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function OverridesPanel({
  order,
  view,
  onApply,
}: {
  order: AdminOrderDetail;
  view: OverrideView;
  onApply: (
    action: OverrideHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<Omit<OverrideView, "history">>,
  ) => void;
}) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const [flow, setFlow] = useState<OverrideFlow | null>(null);
  // These dialogs have no Radix Trigger, so Radix has nothing to return focus to on close (it lands on <body>).
  // Remember the button that opened the flow and give focus back to it once the whole flow has ended
  // (DESIGN 3.7); a step change (form to confirm) moves focus into the next dialog instead.
  const opener = useRef<HTMLElement | null>(null);
  const ended = useRef(false);
  const start = (e: { currentTarget: HTMLElement }, next: OverrideFlow) => {
    opener.current = e.currentTarget;
    ended.current = false;
    setFlow(next);
  };
  const returnFocus = (e: Event) => {
    e.preventDefault();
    if (ended.current) opener.current?.focus();
  };

  // Every way out of a flow (cancel, Escape, confirm) ends here.
  const closeFlow = () => {
    ended.current = true;
    setFlow(null);
  };
  const currentStatus = view.status ?? order.status;
  const currentDeliveryMode = view.deliveryMode ?? order.shipments[0]?.delivery_mode ?? "SELF";
  const currentAddress = view.address ?? addressFromShipTo(order);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          onClick={(e) =>
            start(e, { kind: "fix_address", step: "form", draft: { ...currentAddress } })
          }
        >
          {t("admin.detail.overrides.fixAddress")}
        </Button>
        <Button
          variant="outline"
          onClick={(e) =>
            start(e, {
              kind: "override_delivery_mode",
              step: "form",
              draft: currentDeliveryMode,
            })
          }
        >
          {t("admin.detail.overrides.overrideDeliveryMode")}
        </Button>
        <Button
          variant="outline"
          onClick={(e) =>
            start(e, {
              kind: "override_status",
              step: "form",
              draft: (OVERRIDE_STATUSES.find((s) => s === currentStatus) ??
                "confirmed") as OverrideStatus,
            })
          }
        >
          {t("admin.detail.overrides.overrideStatus")}
        </Button>
        {/* The destructive act sits apart from the others (red only in its dialog). */}
        <Button
          variant="outline"
          className="sm:ms-auto"
          onClick={(e) => start(e, { kind: "force_cancel" })}
        >
          {t("admin.detail.overrides.forceCancel")}
        </Button>
      </div>

      {/* Fix address: collect the new address, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "fix_address" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent onCloseAutoFocus={returnFocus}>
          <DialogHeader>
            <DialogTitle>{t("admin.detail.overrides.fixAddressTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "fix_address" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("admin.detail.overrides.fixAddressLine1")} required>
                {(c) => (
                  <Input
                    {...c}
                    value={flow.draft.line1}
                    onChange={(e) =>
                      setFlow({ ...flow, draft: { ...flow.draft, line1: e.target.value } })
                    }
                    required
                  />
                )}
              </Field>
              <Field label={t("admin.detail.overrides.fixAddressLine2")}>
                {(c) => (
                  <Input
                    {...c}
                    value={flow.draft.line2}
                    onChange={(e) =>
                      setFlow({ ...flow, draft: { ...flow.draft, line2: e.target.value } })
                    }
                  />
                )}
              </Field>
              <Field label={t("admin.detail.overrides.fixAddressCity")} required>
                {(c) => (
                  <Input
                    {...c}
                    value={flow.draft.city}
                    onChange={(e) =>
                      setFlow({ ...flow, draft: { ...flow.draft, city: e.target.value } })
                    }
                    required
                  />
                )}
              </Field>
              <Field label={t("admin.detail.overrides.fixAddressState")} required>
                {(c) => (
                  <Input
                    {...c}
                    value={flow.draft.state}
                    onChange={(e) =>
                      setFlow({ ...flow, draft: { ...flow.draft, state: e.target.value } })
                    }
                    required
                  />
                )}
              </Field>
              <Field label={t("admin.detail.overrides.fixAddressPincode")} required>
                {(c) => (
                  <DigitsInput
                    {...c}
                    value={flow.draft.pincode}
                    maxDigits={6}
                    onValueChange={(v) =>
                      setFlow({ ...flow, draft: { ...flow.draft, pincode: v } })
                    }
                    required
                  />
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">{t("admin.detail.overrides.fixAddressContinue")}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "fix_address" ? (
        <ConfirmOverrideDialog
          onCloseAutoFocus={returnFocus}
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.fixAddressConfirmTitle")}
          confirmLabel={t("admin.detail.overrides.fixAddressConfirm")}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            onApply("fix_address", reason, t("admin.detail.overrides.appliedFixAddress"), {
              address: flow.draft,
            });
            closeFlow();
          }}
        />
      ) : null}

      {/* Override delivery mode: pick the new mode, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "override_delivery_mode" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent onCloseAutoFocus={returnFocus}>
          <DialogHeader>
            <DialogTitle>{t("admin.detail.overrides.overrideDeliveryModeTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "override_delivery_mode" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("admin.detail.deliveryModeLabel")}>
                {(c) => (
                  <Select
                    {...c}
                    value={flow.draft}
                    onChange={(e) => setFlow({ ...flow, draft: e.target.value as DeliveryMode })}
                  >
                    {OVERRIDE_DELIVERY_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`admin.detail.deliveryMode.${m}` as never)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">
                  {t("admin.detail.overrides.overrideDeliveryModeContinue")}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "override_delivery_mode" ? (
        <ConfirmOverrideDialog
          onCloseAutoFocus={returnFocus}
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.overrideDeliveryModeConfirmTitle", {
            mode: t(`admin.detail.deliveryMode.${flow.draft}` as never),
          })}
          confirmLabel={t("admin.detail.overrides.overrideDeliveryModeConfirm")}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const modeLabel = t(`admin.detail.deliveryMode.${flow.draft}` as never);
            onApply(
              "override_delivery_mode",
              reason,
              t("admin.detail.overrides.appliedOverrideDeliveryMode", { mode: modeLabel }),
              { deliveryMode: flow.draft },
            );
            closeFlow();
          }}
        />
      ) : null}

      {/* Override status: pick the new status, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "override_status" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent onCloseAutoFocus={returnFocus}>
          <DialogHeader>
            <DialogTitle>{t("admin.detail.overrides.overrideStatusTitle")}</DialogTitle>
          </DialogHeader>
          {flow?.kind === "override_status" ? (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setFlow({ ...flow, step: "confirm" });
              }}
            >
              <Field label={t("admin.detail.overrides.newStatusLabel")}>
                {(c) => (
                  <Select
                    {...c}
                    value={flow.draft}
                    onChange={(e) => setFlow({ ...flow, draft: e.target.value as OverrideStatus })}
                  >
                    {OVERRIDE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <DialogFooter>
                <Button type="submit">{t("admin.detail.overrides.overrideStatusContinue")}</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {flow?.kind === "override_status" ? (
        <ConfirmOverrideDialog
          onCloseAutoFocus={returnFocus}
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.overrideStatusConfirmTitle", {
            status: label(flow.draft),
          })}
          confirmLabel={t("admin.detail.overrides.overrideStatusConfirm")}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const statusLabel = label(flow.draft);
            onApply(
              "override_status",
              reason,
              t("admin.detail.overrides.appliedOverrideStatus", { status: statusLabel }),
              { status: flow.draft },
            );
            closeFlow();
          }}
        />
      ) : null}

      {/* Force cancel: no extra data to collect, straight to the reason confirmation. */}
      <ConfirmOverrideDialog
        onCloseAutoFocus={returnFocus}
        open={flow?.kind === "force_cancel"}
        title={t("admin.detail.overrides.forceCancelTitle")}
        description={t("admin.detail.overrides.forceCancelBody")}
        confirmLabel={t("admin.detail.overrides.forceCancelConfirm")}
        destructive
        onCancel={closeFlow}
        onConfirm={(reason) => {
          onApply("force_cancel", reason, t("admin.detail.overrides.appliedForceCancel"), {
            status: "cancelled",
          });
          closeFlow();
        }}
      />
    </>
  );
}

export function OrderDetailView({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const locale = useDetailLocale();
  const q = useAdminOrderDetail(orderId);
  const showSkeleton = useDelayed(q.isPending);
  const [view, setView] = useState<OverrideView>(EMPTY_OVERRIDE_VIEW);

  const applyOverride = (
    action: OverrideHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<Omit<OverrideView, "history">>,
  ) => {
    setView((prev) => ({
      ...prev,
      ...patch,
      history: [
        { id: crypto.randomUUID(), action, reason, detail, at: new Date().toISOString() },
        ...prev.history,
      ],
    }));
  };

  let body: ReactNode;
  if (q.isError) {
    body =
      q.error.message === "not_found" ? (
        <NotFoundState
          title={t("admin.detail.notFoundTitle")}
          hint={t("admin.detail.notFoundHint")}
          headingLevel={3}
          back={
            <button
              type="button"
              className={buttonVariants({ variant: "outline" })}
              onClick={onClose}
            >
              {t("admin.detail.backToList")}
            </button>
          }
        />
      ) : isForbidden(q.error) ? (
        <DeskForbidden headingLevel={3} />
      ) : (
        <DeskLoadError
          title={t("admin.detail.errorTitle")}
          headingLevel={3}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 w-full" />
        ))}
      </div>
    ) : null;
  } else {
    const order = q.data;
    const displayedStatus = view.status ?? order.status;
    const displayedAddress = view.address ?? addressFromShipTo(order);

    body = (
      <>
        <Section
          heading={
            <span className="flex flex-wrap items-center gap-2">
              <StatusChip machine="order" status={displayedStatus} label={label(displayedStatus)} />
              <span>{t(`paymentMethod.${order.payment_method}` as never)}</span>
            </span>
          }
        >
          <p className="text-sm text-muted-foreground">{formatDateTime(order.placed_at, locale)}</p>
        </Section>

        <Section heading={t("admin.detail.headingCustomer")}>
          <Card className="space-y-1 p-3 text-sm">
            <p>
              <span className="text-muted-foreground">{t("admin.detail.customerName")}: </span>
              {order.customer.name ?? t("admin.detail.notProvided")}
            </p>
            <p className="tabular-nums">
              <span className="text-muted-foreground">{t("admin.detail.customerPhone")}: </span>
              {order.customer.phone_e164
                ? maskIndianMobile(order.customer.phone_e164)
                : t("admin.detail.notProvided")}
            </p>
          </Card>
        </Section>

        <Section heading={t("admin.detail.headingShipping")}>
          <Card className="space-y-1 p-3 text-sm">
            <p>{displayedAddress.line1}</p>
            {displayedAddress.line2 ? <p>{displayedAddress.line2}</p> : null}
            <p>
              {displayedAddress.city}, {displayedAddress.state}{" "}
              <span className="tabular-nums">{displayedAddress.pincode}</span>
            </p>
          </Card>
        </Section>

        <Section heading={t("admin.detail.headingItems")}>
          <Items items={order.items} />
        </Section>

        <Section heading={t("admin.detail.headingPrice")}>
          <dl className="space-y-1">
            <PriceRow
              label={t("admin.detail.price.itemsSubtotal")}
              amount={order.totals.items_paise}
            />
            <PriceRow
              label={t("admin.detail.price.deliveryFee")}
              amount={order.totals.delivery_fee_paise}
            />
            {order.totals.cod_fee_paise > 0 ? (
              <PriceRow
                label={t("admin.detail.price.codFee")}
                amount={order.totals.cod_fee_paise}
              />
            ) : null}
            {order.totals.round_off_paise !== 0 ? (
              <PriceRow
                label={t("admin.detail.price.roundOff")}
                amount={order.totals.round_off_paise}
              />
            ) : null}
            <div className="flex items-center justify-between border-t border-border pt-1 text-sm font-semibold">
              <dt>{t("admin.detail.price.grandTotal")}</dt>
              <dd className="tabular-nums">
                {formatPaise(order.totals.grand_total_paise, locale)}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">{t("admin.detail.taxPlaceholderNote")}</p>
        </Section>

        <Section heading={t("admin.detail.headingShipments")}>
          <Shipments shipments={order.shipments} />
        </Section>

        {OVERRIDES_AVAILABLE ? (
          <>
            <Section heading={t("admin.detail.headingOverrides")}>
              <OverridesPanel order={order} view={view} onApply={applyOverride} />
            </Section>
            <Section heading={t("admin.detail.headingHistory")}>
              <HistoryList history={view.history} />
            </Section>
          </>
        ) : null}
      </>
    );
  }

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle className="tabular-nums">
            {q.data
              ? t("admin.detail.title", { orderNo: q.data.order_no })
              : t("admin.detail.headingSummary")}
          </SheetTitle>
          <SheetDescription>{t("admin.detail.dataNote")}</SheetDescription>
        </SheetHeader>

        <div aria-live="polite" aria-busy={q.isFetching} className="space-y-6">
          {body}
        </div>

        <SheetFooter className="sticky -bottom-6 z-10 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3">
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("admin.detail.backToList")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
