import { formatPaise } from "@korza/shared";
import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  Field,
  FormMessage,
  Input,
  Skeleton,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { OfferText, StateChip } from "./coupons-page";
import { CouponForm } from "./coupon-form";
import {
  useCoupon,
  useDeleteCoupon,
  useDuplicateCoupon,
  useMoveCoupon,
  useRedemptions,
  useStopCoupon,
} from "./hooks";
import { actionsFor, mapCouponError } from "./model";
import type { Coupon } from "./schema";

type Confirm = "pause" | "end" | "delete" | "submit" | "withdraw" | null;

const CONFIRM_LABEL = {
  submit: "confirm.yesSubmit",
  pause: "confirm.yesPause",
  end: "confirm.yesEnd",
  delete: "confirm.yesDelete",
  withdraw: "confirm.yesWithdraw",
} as const;
const KNOWN_ACTIONS = [
  "coupon.create",
  "coupon.update",
  "coupon.request_approval",
  "coupon.activate",
  "coupon.approve",
  "coupon.reject",
  "coupon.withdraw",
  "coupon.pause",
  "coupon.resume",
  "coupon.end",
  "coupon.release_hold",
  "coupon.duplicate",
];

function formatDay(iso: string | null, locale: "en" | "hi") {
  if (!iso) return "-";
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

function Body({ c }: { c: Coupon }) {
  const t = useTranslations("sellerCoupons");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const navigate = useNavigate();
  const move = useMoveCoupon();
  const stop = useStopCoupon();
  const dup = useDuplicateCoupon();
  const del = useDeleteCoupon();
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reason, setReason] = useState("");
  const [copyCode, setCopyCode] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const red = useRedemptions(c.id, c.status !== "draft");
  const a = actionsFor(c);
  const error = [move, stop, dup, del].find((m) => m.isError)?.error;
  const busy = move.isPending || stop.isPending || dup.isPending || del.isPending;
  const done = () => {
    setConfirm(null);
    setReason("");
  };

  if (editing && a.edit) return <CouponForm coupon={c} />;
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
      <div className="space-y-4 lg:col-span-7">
        <Card className="space-y-2 rounded-2xl p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-lg font-semibold">{c.code}</h2>
            <StateChip c={c} />
          </div>
          <p className="text-base">
            <OfferText c={c} />
            {c.title ? ` · ${c.title}` : ""}
          </p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("detail.budget")}</dt>
            <dd>
              {formatPaise(c.used_paise, locale)} /{" "}
              {c.budget_paise === null ? t("noBudget") : formatPaise(c.budget_paise, locale)}
            </dd>
            <dt className="text-muted-foreground">{t("detail.minOrder")}</dt>
            <dd>{formatPaise(c.min_order_paise, locale)}</dd>
            <dt className="text-muted-foreground">{t("detail.perUser")}</dt>
            <dd>{c.per_user_limit ?? "-"}</dd>
            <dt className="text-muted-foreground">{t("detail.from")}</dt>
            <dd>{formatDay(c.valid_from, locale)}</dd>
            <dt className="text-muted-foreground">{t("detail.to")}</dt>
            <dd>{formatDay(c.valid_to, locale)}</dd>
            <dt className="text-muted-foreground">{t("detail.scope")}</dt>
            <dd>
              {c.category_ids.length + c.product_ids.length === 0
                ? t("scope.all")
                : t("detail.scopeSome", {
                    categories: c.category_ids.length,
                    products: c.product_ids.length,
                  })}
            </dd>
            <dt className="text-muted-foreground">{t("detail.used")}</dt>
            <dd>{t("detail.usedCounts", { ...c.redemptions })}</dd>
          </dl>
          <p className="text-sm text-muted-foreground">{t("form.youPay")}</p>
          {c.first_order_only ? <p className="text-sm">{t("form.firstOrder")}</p> : null}
          {c.auto_apply ? <p className="text-sm">{t("form.autoApply")}</p> : null}
        </Card>
        {c.status === "draft" && c.missing.length ? (
          <p className="text-sm text-muted-foreground">
            {t("detail.missing", {
              list: c.missing.map((m) => t(`missing.${m}` as never)).join(", "),
            })}
          </p>
        ) : null}
        {c.status === "draft" && c.limits.length ? (
          <Alert variant="error">{c.limits.map((l) => t(`limits.${l}` as never)).join(" ")}</Alert>
        ) : null}
        {c.status === "pending_approval" ? (
          <p className="text-sm text-muted-foreground">{t("detail.waiting")}</p>
        ) : null}
        {c.held_by_staff ? <Alert variant="error">{t("detail.held")}</Alert> : null}
        {confirm === null ? (
          <FormMessage tone="error">
            {error ? t(`errors.${mapCouponError(error)}`) : null}
          </FormMessage>
        ) : null}
        {c.status !== "draft" ? (
          <section className="space-y-2">
            <h3 className="text-base font-semibold">{t("detail.redemptions")}</h3>
            {red.isError ? <p className="text-sm">{t("detail.redemptionsError")}</p> : null}
            {red.data && red.data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("detail.noRedemptions")}</p>
            ) : null}
            <ul className="space-y-1 text-sm">
              {red.data?.items.map((r) => (
                <li key={r.id}>
                  {t("detail.redemptionLine", {
                    order: r.order_no ?? "-",
                    amount: formatPaise(r.discount_paise, locale),
                    status: t(
                      `redemptionStatus.${["held", "applied", "released"].includes(r.status) ? r.status : "other"}` as never,
                    ),
                  })}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {c.history?.length ? (
          <section className="space-y-2">
            <h3 className="text-base font-semibold">{t("detail.history")}</h3>
            <ul className="space-y-1 text-sm">
              {c.history.map((h, i) => (
                <li key={i}>
                  {formatDay(h.at, locale)} ·{" "}
                  {KNOWN_ACTIONS.includes(h.action)
                    ? // message keys cannot hold a dot (use-intl INVALID_KEY), so coupon.create is stored as coupon_create
                      t(`history.${h.action.replace(/\./g, "_")}` as never)
                    : t("history.other")}
                  {h.by_staff ? ` (${t("detail.byStaff")})` : ""}
                  {h.reason ? ` · ${h.reason}` : ""}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <div className="space-y-4 lg:col-span-5">
        <Card className="rounded-2xl p-5">
          <div className="flex flex-wrap gap-2">
            {a.edit ? (
              <Button variant="outline" onClick={() => setEditing(true)}>
                {t("actions.edit")}
              </Button>
            ) : null}
            {a.submit ? (
              <Button onClick={() => setConfirm("submit")}>{t("actions.submit")}</Button>
            ) : null}
            {a.withdraw ? (
              <Button variant="outline" disabled={busy} onClick={() => setConfirm("withdraw")}>
                {t("actions.withdraw")}
              </Button>
            ) : null}
            {a.pause ? (
              <Button variant="outline" onClick={() => setConfirm("pause")}>
                {t("actions.pause")}
              </Button>
            ) : null}
            {a.resume ? (
              <Button
                disabled={busy}
                onClick={() => move.mutate({ id: c.id, version: c.version, action: "resume" })}
              >
                {t("actions.resume")}
              </Button>
            ) : null}
            {a.end ? (
              <Button variant="outline" onClick={() => setConfirm("end")}>
                {t("actions.end")}
              </Button>
            ) : null}
            {a.remove ? (
              <Button variant="outline" onClick={() => setConfirm("delete")}>
                {t("actions.delete")}
              </Button>
            ) : null}
            {a.duplicate ? (
              <Button variant="outline" onClick={() => setCopyCode("")}>
                {t("actions.duplicate")}
              </Button>
            ) : null}
          </div>
        </Card>

        {copyCode !== null ? (
          <Card className="space-y-3 rounded-2xl p-5">
            <Field label={t("actions.copyCode")} hint={t("form.codeHint")}>
              {(ctl) => (
                <Input
                  {...ctl}
                  value={copyCode}
                  maxLength={20}
                  onChange={(e) => setCopyCode(e.target.value.toUpperCase())}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button
                disabled={busy || !/^[A-Z0-9]{4,20}$/.test(copyCode)}
                onClick={() =>
                  dup.mutate(
                    { id: c.id, code: copyCode },
                    {
                      onSuccess: (n) =>
                        void navigate({ to: "/coupons/$couponId", params: { couponId: n.id } }),
                    },
                  )
                }
              >
                {t("actions.copyMake")}
              </Button>
              <Button variant="outline" onClick={() => setCopyCode(null)}>
                {t("confirm.no")}
              </Button>
            </div>
          </Card>
        ) : null}
      </div>

      {/* Every act that ends, removes, pauses or sends asks first in one dialog that names the act (wave 1 T2). */}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) done();
        }}
        title={confirm ? t(`confirm.${confirm}`, { code: c.code }) : ""}
        confirmLabel={confirm ? t(CONFIRM_LABEL[confirm]) : ""}
        pendingLabel={t("confirm.working")}
        cancelLabel={t("confirm.no")}
        tone={confirm === "end" || confirm === "delete" ? "destructive" : "default"}
        pending={busy}
        error={error ? t(`errors.${mapCouponError(error)}`) : null}
        onConfirm={async () => {
          const r = reason.trim() || null;
          if (confirm === "pause" || confirm === "end")
            await stop.mutateAsync({ id: c.id, version: c.version, action: confirm, reason: r });
          else if (confirm === "submit" || confirm === "withdraw")
            await move.mutateAsync({ id: c.id, version: c.version, action: confirm });
          else if (confirm === "delete") {
            await del.mutateAsync({ id: c.id, version: c.version });
            await navigate({ to: "/coupons" });
          }
          done();
        }}
      >
        {confirm === "pause" || confirm === "end" ? (
          <Field label={t("confirm.reason")} hint={t("confirm.reasonHint")} className="py-2">
            {(ctl) => (
              <Input
                {...ctl}
                size="lg"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

/** /coupons/$couponId: one coupon, its steps and its use. */
export function CouponDetail({ id }: { id: string }) {
  const t = useTranslations("sellerCoupons");
  const { agentOnly, ready } = useAgentOnly();
  const q = useCoupon(id, ready && !agentOnly);
  const showSkeleton = useDelayed(q.isPending);
  if (agentOnly) return <p className="text-base">{t("agentNote")}</p>;
  if (q.isError)
    return (
      <ErrorState
        title={t(`errors.${mapCouponError(q.error)}`)}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  if (!ready || q.isPending)
    return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;
  return <Body key={`${q.data.id}-${q.data.version}`} c={q.data} />;
}
