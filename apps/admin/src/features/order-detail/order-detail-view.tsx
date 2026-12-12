import { formatPaise, maskIndianMobile } from "@korza/shared";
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
  CheckCircle2,
  Circle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DigitsInput,
  Field,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useOrderStatusLabel } from "../orders/hooks";
import {
  OVERRIDE_DELIVERY_MODES,
  OVERRIDE_STATUSES,
  getMockOrderDetail,
  type DeliveryMode,
  type OrderDetailMock,
  type OverrideHistoryEntry,
  type OverrideStatus,
  type ShippingAddress,
} from "./mock";

const LOCALE = "en" as const;
const selectClass = "h-11 w-full rounded-md border border-border bg-background px-3 text-sm md:h-9";

type OverrideFlow =
  | { kind: "force_cancel" }
  | { kind: "fix_address"; step: "form" | "confirm"; draft: ShippingAddress }
  | { kind: "override_delivery_mode"; step: "form" | "confirm"; draft: DeliveryMode }
  | { kind: "override_status"; step: "form" | "confirm"; draft: OverrideStatus };

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function PriceRow({ label, amount }: { label: ReactNode; amount: number }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{formatPaise(amount, LOCALE)}</dd>
    </div>
  );
}

function Timeline({ order }: { order: OrderDetailMock }) {
  const t = useTranslations("orders");
  return (
    <ol className="space-y-2">
      {order.timeline.map((step) => {
        const done = step.at !== null;
        return (
          <li key={step.key} className="flex items-start gap-2 text-sm">
            {done ? (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
            ) : (
              <Circle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <span className={cn("flex-1", !done && "text-muted-foreground")}>
              {t(`admin.detail.timelineSteps.${step.key}` as never)}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {done ? formatDateTime(step.at!, LOCALE) : t("admin.detail.timelineNotYet")}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function HistoryList({ history }: { history: OverrideHistoryEntry[] }) {
  const t = useTranslations("orders");
  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("admin.detail.historyEmpty")}</p>;
  }
  return (
    <ul className="space-y-2">
      {history.map((h) => (
        <li key={h.id} className="rounded-md border border-border p-2 text-sm">
          <p>{t("admin.detail.overrides.historyEntry", { summary: h.detail, reason: h.reason })}</p>
          <p className="text-muted-foreground tabular-nums">{formatDateTime(h.at, LOCALE)}</p>
        </li>
      ))}
    </ul>
  );
}

/** The mandatory-reason + maker-checker confirmation shared by every override action. */
function ConfirmOverrideDialog({
  open,
  title,
  description,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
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
      <AlertDialogContent>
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
            {t("admin.detail.overrides.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function OverridesPanel({
  order,
  onApply,
}: {
  order: OrderDetailMock;
  onApply: (
    action: OverrideHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<OrderDetailMock>,
  ) => void;
}) {
  const t = useTranslations("orders");
  const label = useOrderStatusLabel();
  const [flow, setFlow] = useState<OverrideFlow | null>(null);

  const closeFlow = () => setFlow(null);

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setFlow({ kind: "force_cancel" })}>
          {t("admin.detail.overrides.forceCancel")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setFlow({ kind: "fix_address", step: "form", draft: { ...order.shipping_address } })
          }
        >
          {t("admin.detail.overrides.fixAddress")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setFlow({
              kind: "override_delivery_mode",
              step: "form",
              draft: order.delivery_mode,
            })
          }
        >
          {t("admin.detail.overrides.overrideDeliveryMode")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            setFlow({
              kind: "override_status",
              step: "form",
              draft: (OVERRIDE_STATUSES.find((s) => s === order.status) ??
                "confirmed") as OverrideStatus,
            })
          }
        >
          {t("admin.detail.overrides.overrideStatus")}
        </Button>
      </div>

      {/* Fix address: collect the new address, then confirm with a reason. */}
      <Dialog
        open={flow?.kind === "fix_address" && flow.step === "form"}
        onOpenChange={(next) => !next && closeFlow()}
      >
        <DialogContent>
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
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.fixAddressConfirmTitle")}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            onApply("fix_address", reason, t("admin.detail.overrides.appliedFixAddress"), {
              shipping_address: flow.draft,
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
        <DialogContent>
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
                  <select
                    {...c}
                    className={selectClass}
                    value={flow.draft}
                    onChange={(e) => setFlow({ ...flow, draft: e.target.value as DeliveryMode })}
                  >
                    {OVERRIDE_DELIVERY_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`admin.detail.deliveryMode.${m}` as never)}
                      </option>
                    ))}
                  </select>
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
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.overrideDeliveryModeConfirmTitle", {
            mode: t(`admin.detail.deliveryMode.${flow.draft}` as never),
          })}
          onCancel={closeFlow}
          onConfirm={(reason) => {
            const modeLabel = t(`admin.detail.deliveryMode.${flow.draft}` as never);
            onApply(
              "override_delivery_mode",
              reason,
              t("admin.detail.overrides.appliedOverrideDeliveryMode", { mode: modeLabel }),
              { delivery_mode: flow.draft },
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
        <DialogContent>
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
                  <select
                    {...c}
                    className={selectClass}
                    value={flow.draft}
                    onChange={(e) => setFlow({ ...flow, draft: e.target.value as OverrideStatus })}
                  >
                    {OVERRIDE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {label(s)}
                      </option>
                    ))}
                  </select>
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
          open={flow.step === "confirm"}
          title={t("admin.detail.overrides.overrideStatusConfirmTitle", {
            status: label(flow.draft),
          })}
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
        open={flow?.kind === "force_cancel"}
        title={t("admin.detail.overrides.forceCancelTitle")}
        description={t("admin.detail.overrides.forceCancelBody")}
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
  const [order, setOrder] = useState<OrderDetailMock>(() => getMockOrderDetail(orderId));

  const applyOverride = (
    action: OverrideHistoryEntry["action"],
    reason: string,
    detail: string,
    patch: Partial<OrderDetailMock>,
  ) => {
    setOrder((prev) => ({
      ...prev,
      ...patch,
      history: [
        { id: crypto.randomUUID(), action, reason, detail, at: new Date().toISOString() },
        ...prev.history,
      ],
    }));
  };

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle>{t("admin.detail.headingSummary")}</SheetTitle>
            <span className="tabular-nums">{order.order_no}</span>
          </div>
          <SheetDescription>{t("admin.detail.mockNote")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6">
          <Section
            heading={
              <span className="flex flex-wrap items-center gap-2">
                <StatusChip machine="order" status={order.status} label={label(order.status)} />
                <span>{t(`paymentMethod.${order.payment_method}` as never)}</span>
              </span>
            }
          >
            <p className="text-sm text-muted-foreground">
              {formatDateTime(order.placed_at, LOCALE)}
            </p>
          </Section>

          <Section heading={t("admin.detail.headingCustomer")}>
            <Card className="space-y-1 p-3 text-sm">
              <p>
                <span className="text-muted-foreground">{t("admin.detail.customerName")}: </span>
                {order.customer.name}
              </p>
              <p className="tabular-nums">
                <span className="text-muted-foreground">{t("admin.detail.customerPhone")}: </span>
                {maskIndianMobile(order.customer.phone)}
              </p>
            </Card>
          </Section>

          <Section heading={t("admin.detail.headingShipping")}>
            <Card className="space-y-1 p-3 text-sm">
              <p>{order.shipping_address.line1}</p>
              {order.shipping_address.line2 ? <p>{order.shipping_address.line2}</p> : null}
              <p>
                {order.shipping_address.city}, {order.shipping_address.state}{" "}
                <span className="tabular-nums">{order.shipping_address.pincode}</span>
              </p>
              <p className="text-muted-foreground">
                {t("admin.detail.deliveryModeLabel")}:{" "}
                {t(`admin.detail.deliveryMode.${order.delivery_mode}` as never)}
              </p>
            </Card>
          </Section>

          <Section heading={t("admin.detail.headingPrice")}>
            <dl className="space-y-1">
              <PriceRow
                label={t("admin.detail.price.itemsSubtotal")}
                amount={order.price.items_subtotal_paise}
              />
              {order.price.discount_paise > 0 ? (
                <PriceRow
                  label={t("admin.detail.price.discount")}
                  amount={-order.price.discount_paise}
                />
              ) : null}
              <PriceRow
                label={t("admin.detail.price.deliveryFee")}
                amount={order.price.delivery_fee_paise}
              />
              <PriceRow label={t("admin.detail.price.gst")} amount={order.price.gst_paise} />
              <div className="flex items-center justify-between border-t border-border pt-1 text-sm font-semibold">
                <dt>{t("admin.detail.price.grandTotal")}</dt>
                <dd className="tabular-nums">
                  {formatPaise(order.price.grand_total_paise, LOCALE)}
                </dd>
              </div>
            </dl>
          </Section>

          <Section heading={t("admin.detail.headingTimeline")}>
            <Timeline order={order} />
          </Section>

          <Section heading={t("admin.detail.headingOverrides")}>
            <OverridesPanel order={order} onApply={applyOverride} />
          </Section>

          <Section heading={t("admin.detail.headingHistory")}>
            <HistoryList history={order.history} />
          </Section>
        </div>

        <SheetFooter>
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
