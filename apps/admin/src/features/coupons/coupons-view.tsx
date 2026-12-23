import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Skeleton,
  Textarea,
  formatDateTime,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Select,
  FilterPills,
  StatusChip,
  humaniseCode,
  navIcons,
  buttonVariants,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { SignalsPanel } from "./signals-panel";
import { CouponsApiError, type Transition } from "./api";
import {
  useCan,
  useCoupon,
  useCoupons,
  useDeleteDraft,
  useDuplicateCoupon,
  useMoveCoupon,
  useRedemptions,
  useSaveCoupon,
} from "./hooks";
import {
  actionsFor,
  bpsToPercent,
  isoToIst,
  istToIso,
  mapCouponsError,
  paiseToRupees,
  parseIds,
  percentToBps,
  rupeesToPaise,
} from "./model";
import { COUPON_STATES, type Coupon } from "./schema";

const LOCALE = "en" as const;
type Translate = (key: string, values?: Record<string, unknown>) => string;
const rupees = (p: number | null) => (p === null ? "—" : formatPaise(p, LOCALE));

/** A refused write in words (never the raw server text). */
function ErrorText({ error }: { error: unknown }) {
  const t = useTranslations("adminCoupons");
  const code = mapCouponsError(error);
  const missing =
    code === "not_complete" && error instanceof CouponsApiError && error.details
      ? error.details
          .split(",")
          .map((m) => t(`missing.${m}` as never))
          .join(", ")
      : "";
  return (
    <>
      {t(`errors.${code}` as never)}
      {missing ? ` ${missing}` : ""}
    </>
  );
}

function ErrorLine({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <Alert variant="error">
      <ErrorText error={error} />
    </Alert>
  );
}

/**
 * The coupon's state as the shared status chip (admin-platform-12). The shared map has no coupon machine, so each
 * state borrows a look with the same meaning: draft neutral, waiting amber clock, active green, scheduled blue clock,
 * paused amber warning, ended grey.
 */
const STATE_LOOK = {
  draft: { machine: "content_page", status: "draft" },
  pending_approval: { machine: "commission_rate_request", status: "pending" },
  active: { machine: "commission_rate", status: "active" },
  scheduled: { machine: "commission_rate", status: "scheduled" },
  paused: { machine: "trust_risk", status: "medium" },
  expired: { machine: "commission_rate", status: "expired" },
} as const;

function StateChip({ c }: { c: Coupon }) {
  const t = useTranslations("adminCoupons");
  const look = STATE_LOOK[c.state as keyof typeof STATE_LOOK] ?? STATE_LOOK.expired;
  const key = `state.${c.state}`;
  return (
    <StatusChip
      machine={look.machine}
      status={look.status}
      label={t.has(key as never) ? t(key as never) : humaniseCode(c.state)}
    />
  );
}

function summary(c: Coupon): string {
  const off = c.kind === "percent" ? `${bpsToPercent(c.value_bps)}%` : rupees(c.value_paise);
  const cap =
    c.kind === "percent" && c.max_discount_paise ? ` (max ${rupees(c.max_discount_paise)})` : "";
  return `${off}${cap}`;
}

/**
 * A reason is always required for pause, resume, end and reject: it is kept in the audit trail. The confirm button
 * names the act; stopping a coupon (reject, pause, end) is red (wave 1 T2).
 */
function ReasonDialog({
  title,
  body,
  confirmLabel,
  destructive,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  destructive: boolean;
  busy: boolean;
  error: unknown;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminCoupons");
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  const bad = reason.trim() === "";
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => (!o ? onCancel() : undefined)}
      title={title}
      description={body}
      confirmLabel={confirmLabel}
      cancelLabel={t("cancel")}
      tone={destructive ? "destructive" : "default"}
      pending={busy}
      error={error ? <ErrorText error={error} /> : null}
      onConfirm={() => {
        if (bad) setShow(true);
        else onConfirm(reason.trim());
      }}
    >
      <Field
        label={t("reason.label")}
        hint={t("reason.hint")}
        error={show && bad ? t("reason.required") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

type FormState = {
  code: string;
  title: string;
  kind: "percent" | "flat";
  value: string;
  maxDiscount: string;
  minOrder: string;
  budget: string;
  perUser: string;
  firstOrderOnly: boolean;
  autoApply: boolean;
  from: string;
  to: string;
  sellerId: string;
  categories: string;
  products: string;
};

const blank: FormState = {
  code: "",
  title: "",
  kind: "percent",
  value: "",
  maxDiscount: "",
  minOrder: "",
  budget: "",
  perUser: "",
  firstOrderOnly: false,
  autoApply: false,
  from: "",
  to: "",
  sellerId: "",
  categories: "",
  products: "",
};

const fromCoupon = (c: Coupon): FormState => ({
  code: c.code,
  title: c.title ?? "",
  kind: c.kind,
  value: c.kind === "percent" ? bpsToPercent(c.value_bps) : paiseToRupees(c.value_paise),
  maxDiscount: paiseToRupees(c.max_discount_paise),
  minOrder: c.min_order_paise ? paiseToRupees(c.min_order_paise) : "",
  budget: paiseToRupees(c.budget_paise),
  perUser: c.per_user_limit === null ? "" : String(c.per_user_limit),
  firstOrderOnly: c.first_order_only,
  autoApply: c.auto_apply,
  from: isoToIst(c.valid_from),
  to: isoToIst(c.valid_to),
  sellerId: c.seller_id ?? "",
  categories: c.category_ids.join(", "),
  products: c.product_ids.join(", "),
});

/** Checks every field before sending; the server checks again. Returns the request body or the names of the bad fields. */
export function buildInput(f: FormState): { input: Record<string, unknown> } | { bad: string[] } {
  const bad: string[] = [];
  const code = f.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(code)) bad.push("code");
  const input: Record<string, unknown> = {
    code,
    title: f.title.trim() || null,
    kind: f.kind,
    first_order_only: f.firstOrderOnly,
    auto_apply: f.autoApply,
  };
  if (f.kind === "percent") {
    const bps = percentToBps(f.value);
    if (bps === null) bad.push("value");
    input.value_bps = bps;
    input.value_paise = null;
    const cap = f.maxDiscount.trim() === "" ? null : rupeesToPaise(f.maxDiscount);
    if (f.maxDiscount.trim() !== "" && (cap === null || cap <= 0)) bad.push("maxDiscount");
    input.max_discount_paise = cap;
  } else {
    const p = rupeesToPaise(f.value);
    if (p === null || p <= 0) bad.push("value");
    input.value_paise = p;
    input.value_bps = null;
    input.max_discount_paise = null;
  }
  const min = f.minOrder.trim() === "" ? 0 : rupeesToPaise(f.minOrder);
  if (min === null) bad.push("minOrder");
  input.min_order_paise = min;
  const budget = f.budget.trim() === "" ? null : rupeesToPaise(f.budget);
  if (f.budget.trim() !== "" && (budget === null || budget <= 0)) bad.push("budget");
  input.budget_paise = budget;
  const per = f.perUser.trim() === "" ? null : Number(f.perUser);
  if (f.perUser.trim() !== "" && (!Number.isInteger(per) || per! < 1 || per! > 1000))
    bad.push("perUser");
  input.per_user_limit = per;
  const from = istToIso(f.from);
  const to = f.to === "" ? null : istToIso(f.to);
  if (!from) bad.push("from");
  if (f.to !== "" && !to) bad.push("to");
  if (from && to && Date.parse(to) <= Date.parse(from)) bad.push("to");
  input.valid_from = from;
  input.valid_to = to;
  const seller = f.sellerId.trim().toLowerCase();
  if (seller !== "" && parseIds(seller)?.length !== 1) bad.push("sellerId");
  input.seller_id = seller === "" ? null : seller;
  const cats = parseIds(f.categories);
  if (cats === null) bad.push("categories");
  input.category_ids = cats ?? [];
  const prods = parseIds(f.products);
  if (prods === null) bad.push("products");
  input.product_ids = prods ?? [];
  return bad.length ? { bad } : { input };
}

function CouponForm({ coupon, onClose }: { coupon: Coupon | null; onClose: () => void }) {
  const t = useTranslations("adminCoupons");
  const save = useSaveCoupon();
  const [f, setF] = useState<FormState>(coupon ? fromCoupon(coupon) : blank);
  const [bad, setBad] = useState<string[]>([]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));
  const err = (k: string) => (bad.includes(k) ? t(`form.bad.${k}` as never) : undefined);

  const submit = () => {
    const r = buildInput(f);
    if ("bad" in r) {
      setBad(r.bad);
      return;
    }
    setBad([]);
    save.mutate(
      { id: coupon?.id ?? null, version: coupon?.version ?? null, input: r.input },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{coupon ? t("form.editTitle") : t("form.newTitle")}</DialogTitle>
          <DialogDescription>{t("form.intro")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Field label={t("form.code")} hint={t("form.codeHint")} error={err("code")} required>
            {(c) => (
              <Input
                {...c}
                value={f.code}
                maxLength={20}
                onChange={(e) => set("code", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.title")} hint={t("form.titleHint")}>
            {(c) => (
              <Input
                {...c}
                value={f.title}
                maxLength={80}
                onChange={(e) => set("title", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.kind")} required>
            {(c) => (
              <Select
                {...c}
                value={f.kind}
                onChange={(e) => set("kind", e.target.value as FormState["kind"])}
              >
                <option value="percent">{t("form.kindPercent")}</option>
                <option value="flat">{t("form.kindFlat")}</option>
              </Select>
            )}
          </Field>
          <Field
            label={f.kind === "percent" ? t("form.valuePercent") : t("form.valueFlat")}
            error={err("value")}
            required
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={f.value}
                onChange={(e) => set("value", e.target.value)}
              />
            )}
          </Field>
          {f.kind === "percent" ? (
            <Field
              label={t("form.maxDiscount")}
              hint={t("form.maxDiscountHint")}
              error={err("maxDiscount")}
            >
              {(c) => (
                <Input
                  {...c}
                  inputMode="decimal"
                  value={f.maxDiscount}
                  onChange={(e) => set("maxDiscount", e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <Field label={t("form.minOrder")} hint={t("form.minOrderHint")} error={err("minOrder")}>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={f.minOrder}
                onChange={(e) => set("minOrder", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.budget")} hint={t("form.budgetHint")} error={err("budget")}>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={f.budget}
                onChange={(e) => set("budget", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.perUser")} hint={t("form.perUserHint")} error={err("perUser")}>
            {(c) => (
              <Input
                {...c}
                inputMode="numeric"
                value={f.perUser}
                onChange={(e) => set("perUser", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.from")} hint={t("form.istHint")} error={err("from")} required>
            {(c) => (
              <Input
                {...c}
                type="datetime-local"
                value={f.from}
                onChange={(e) => set("from", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("form.to")} hint={t("form.toHint")} error={err("to")}>
            {(c) => (
              <Input
                {...c}
                type="datetime-local"
                value={f.to}
                onChange={(e) => set("to", e.target.value)}
              />
            )}
          </Field>
          <Checkbox
            label={t("form.firstOrderOnly")}
            checked={f.firstOrderOnly}
            onChange={(e) => set("firstOrderOnly", e.target.checked)}
          />
          <Checkbox
            label={t("form.autoApply")}
            checked={f.autoApply}
            onChange={(e) => set("autoApply", e.target.checked)}
          />
          <details className="rounded-md border border-border p-3">
            <summary className="min-h-11 cursor-pointer text-sm font-medium">
              {t("form.scope")}
            </summary>
            <p className="text-sm text-muted-foreground">{t("form.scopeHint")}</p>
            <div className="mt-2 grid gap-3">
              <Field label={t("form.sellerId")} error={err("sellerId")}>
                {(c) => (
                  <Input
                    {...c}
                    value={f.sellerId}
                    onChange={(e) => set("sellerId", e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("form.categories")} error={err("categories")}>
                {(c) => (
                  <Textarea
                    {...c}
                    value={f.categories}
                    onChange={(e) => set("categories", e.target.value)}
                  />
                )}
              </Field>
              <Field label={t("form.products")} error={err("products")}>
                {(c) => (
                  <Textarea
                    {...c}
                    value={f.products}
                    onChange={(e) => set("products", e.target.value)}
                  />
                )}
              </Field>
            </div>
          </details>
          <p className="text-sm text-muted-foreground">{t("form.funding")}</p>
        </div>
        <ErrorLine error={save.error} />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={save.isPending} onClick={submit}>
            {t("form.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DetailDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("adminCoupons");
  const locale = useLocale() as "en" | "hi";
  const from = (iso: string | null) => (iso ? formatDateTime(iso, locale) : null);
  const q = useCoupon(id);
  const red = useRedemptions(id);
  const c = q.data;
  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{c ? c.code : t("loading")}</DialogTitle>
          <DialogDescription>{c ? summary(c) : ""}</DialogDescription>
        </DialogHeader>
        {q.isError ? (
          <DeskQueryError
            error={q.error}
            title={t("detail.loadError")}
            headingLevel={3}
            onRetry={() => void q.refetch()}
            retrying={q.isFetching}
          />
        ) : null}
        {c ? (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <dt className="text-muted-foreground">{t("detail.budget")}</dt>
              <dd>
                {rupees(c.used_paise)} / {rupees(c.budget_paise)}
              </dd>
              <dt className="text-muted-foreground">{t("detail.perUser")}</dt>
              <dd>{c.per_user_limit ?? "—"}</dd>
              <dt className="text-muted-foreground">{t("detail.minOrder")}</dt>
              <dd>{rupees(c.min_order_paise)}</dd>
              <dt className="text-muted-foreground">{t("detail.window")}</dt>
              <dd>
                {c.valid_from && c.valid_to
                  ? t("detail.windowBoth", { from: from(c.valid_from)!, to: from(c.valid_to)! })
                  : c.valid_from
                    ? t("detail.windowFrom", { from: from(c.valid_from)! })
                    : c.valid_to
                      ? t("detail.windowUntil", { to: from(c.valid_to)! })
                      : t("detail.windowNone")}
              </dd>
              <dt className="text-muted-foreground">{t("detail.redemptions")}</dt>
              <dd>
                {t("detail.redemptionCounts", {
                  held: c.redemptions.held,
                  applied: c.redemptions.applied,
                  released: c.redemptions.released,
                })}
              </dd>
            </dl>
            {c.missing.length ? (
              <Alert variant="info">
                {t("detail.missing")} {c.missing.map((m) => t(`missing.${m}` as never)).join(", ")}
              </Alert>
            ) : null}
            <h3 className="font-semibold">{t("detail.redemptionList")}</h3>
            {red.data && red.data.items.length === 0 ? (
              <p className="text-muted-foreground">{t("detail.noRedemptions")}</p>
            ) : null}
            <ul className="space-y-1">
              {red.data?.items.map((r) => (
                <li key={r.id} className="flex justify-between gap-2">
                  <span>{r.order_no ?? "—"}</span>
                  <span>
                    {rupees(r.discount_paise)} · {t(`redemption.${r.status}` as never)}
                  </span>
                </li>
              ))}
            </ul>
            <h3 className="font-semibold">{t("detail.history")}</h3>
            <ul className="space-y-1">
              {c.history?.map((h, i) => (
                <li key={i}>
                  {formatDateTime(h.at, locale)} ·{" "}
                  {t.has(`action.${h.action.replace("coupon.", "")}` as never)
                    ? t(`action.${h.action.replace("coupon.", "")}` as never)
                    : humaniseCode(h.action)}
                  {h.reason ? ` · ${h.reason}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Pending =
  | { kind: "form"; coupon: Coupon | null }
  | { kind: "detail"; id: string }
  | { kind: "reason"; action: Transition; coupon: Coupon }
  | { kind: "activate" | "approve"; coupon: Coupon }
  | { kind: "duplicate"; coupon: Coupon }
  | { kind: "delete"; coupon: Coupon };

export function CouponsView() {
  const t = useTranslations("adminCoupons");
  const locale = useLocale() as "en" | "hi";
  const [state, setState] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [newCode, setNewCode] = useState("");
  const list = useCoupons(state, search);
  const canManage = useCan("coupons.manage").data === true;
  const canApprove = useCan("coupons.approve").data === true;
  const move = useMoveCoupon();
  const dup = useDuplicateCoupon();
  const del = useDeleteDraft();
  const can = { manage: canManage, approve: canApprove };
  const close = () => {
    setPending(null);
    setNewCode("");
    move.reset();
    dup.reset();
    del.reset();
  };

  const run = (kind: Transition, c: Coupon, reason = "") =>
    move.mutate({ kind, id: c.id, version: c.version, reason }, { onSuccess: close });

  return (
    <section className="space-y-4">
      <FilterPills
        label={t("tabs.label")}
        options={(["all", ...COUPON_STATES] as const).map((s) => ({
          value: s,
          label: t(`tabs.${s}` as never),
          count: s !== "all" && list.data ? list.data.counts[s] : undefined,
        }))}
        value={state}
        onValueChange={setState}
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 max-w-md flex-1">
          <Field label={t("search.label")}>
            {(c) => (
              <Input
                {...c}
                type="search"
                value={search}
                maxLength={40}
                onChange={(e) => setSearch(e.target.value)}
              />
            )}
          </Field>
        </div>
        {canManage ? (
          <Button onClick={() => setPending({ kind: "form", coupon: null })}>{t("new")}</Button>
        ) : null}
      </div>

      {canManage || canApprove ? <SignalsPanel /> : null}

      {list.isError ? (
        <DeskQueryError
          error={list.error}
          title={t("loadError")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : null}
      {list.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {list.data && list.data.items.length === 0 ? (
        <Card>
          <EmptyState
            className="py-8"
            icon={<navIcons.coupons />}
            title={state !== "all" || search.trim() !== "" ? t("emptyFiltered") : t("empty")}
            hint={state !== "all" || search.trim() !== "" ? t("emptyFilteredHint") : t("emptyHint")}
            secondaryAction={
              state !== "all" || search.trim() !== "" ? (
                <button
                  type="button"
                  className={buttonVariants({ variant: "outline" })}
                  onClick={() => {
                    setState("all");
                    setSearch("");
                  }}
                >
                  {t("clearFilters")}
                </button>
              ) : undefined
            }
          />
        </Card>
      ) : null}
      <ul className="space-y-3">
        {list.data?.items.map((c) => {
          const a = actionsFor(c, can);
          return (
            <li key={c.id}>
              <Card className="space-y-2 p-4">
                <div role="group" aria-label={c.code} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">{c.code}</h2>
                    <StateChip c={c} />
                    {c.title ? (
                      <span className="text-sm text-muted-foreground">{c.title}</span>
                    ) : null}
                  </div>
                  <p className="text-sm">
                    {summary(c)} ·{" "}
                    {t("row.budget", { used: rupees(c.used_paise), total: rupees(c.budget_paise) })}
                    {c.valid_to
                      ? ` · ${t("row.until", { date: formatDateTime(c.valid_to, locale) })}`
                      : ""}
                  </p>
                  {c.created_via === "seller" ? (
                    <p className="text-sm text-muted-foreground">
                      {t("row.fromShop", { name: c.seller_name ?? "" })}
                      {c.held_by_staff ? ` ${t("row.held")}` : ""}
                    </p>
                  ) : null}
                  {c.status === "draft" && c.missing.length ? (
                    <p className="text-sm text-muted-foreground">
                      {t("row.missing", {
                        list: c.missing.map((m) => t(`missing.${m}` as never)).join(", "),
                      })}
                    </p>
                  ) : null}
                  {c.status === "pending_approval" ? (
                    <p className="text-sm text-muted-foreground">
                      {c.requested_by_me ? t("row.waitingOther") : t("row.waitingYou")}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPending({ kind: "detail", id: c.id })}
                    >
                      {t("actions.details")}
                    </Button>
                    {a.edit ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "form", coupon: c })}
                      >
                        {t("actions.edit")}
                      </Button>
                    ) : null}
                    {/* Row actions are outline: "New coupon" is the one primary; acts are confirmed in a dialog. */}
                    {a.activate ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "activate", coupon: c })}
                      >
                        {t("actions.activate")}
                      </Button>
                    ) : null}
                    {a.approve ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "approve", coupon: c })}
                      >
                        {t("actions.approve")}
                      </Button>
                    ) : null}
                    {a.reject ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "reason", action: "reject", coupon: c })}
                      >
                        {t("actions.reject")}
                      </Button>
                    ) : null}
                    {a.pause ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "reason", action: "pause", coupon: c })}
                      >
                        {t("actions.pause")}
                      </Button>
                    ) : null}
                    {a.resume ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "reason", action: "resume", coupon: c })}
                      >
                        {c.created_via === "seller"
                          ? t("actions.releaseHold")
                          : t("actions.resume")}
                      </Button>
                    ) : null}
                    {a.end ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "reason", action: "end", coupon: c })}
                      >
                        {t("actions.end")}
                      </Button>
                    ) : null}
                    {a.duplicate ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "duplicate", coupon: c })}
                      >
                        {t("actions.duplicate")}
                      </Button>
                    ) : null}
                    {a.remove ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setPending({ kind: "delete", coupon: c })}
                      >
                        {t("actions.delete")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </Card>
            </li>
          );
        })}
      </ul>

      {pending?.kind === "form" ? <CouponForm coupon={pending.coupon} onClose={close} /> : null}
      {pending?.kind === "detail" ? <DetailDialog id={pending.id} onClose={close} /> : null}
      {pending?.kind === "reason" ? (
        <ReasonDialog
          title={(t as Translate)(
            pending.action === "resume" && pending.coupon.created_via === "seller"
              ? "reasonTitle.release"
              : `reasonTitle.${pending.action}`,
            { code: pending.coupon.code },
          )}
          body={t(
            (pending.action === "resume" && pending.coupon.created_via === "seller"
              ? "reasonBody.release"
              : `reasonBody.${pending.action}`) as never,
          )}
          confirmLabel={t(
            (pending.action === "resume" && pending.coupon.created_via === "seller"
              ? "reasonAction.release"
              : `reasonAction.${pending.action}`) as never,
          )}
          destructive={pending.action !== "resume"}
          busy={move.isPending}
          error={move.error}
          onCancel={close}
          onConfirm={(reason) => run(pending.action, pending.coupon, reason)}
        />
      ) : null}
      {pending?.kind === "activate" || pending?.kind === "approve" ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => (!o ? close() : undefined)}
          title={(t as Translate)(`confirmTitle.${pending.kind}`, { code: pending.coupon.code })}
          description={
            pending.kind === "activate" && pending.coupon.needs_approval
              ? t("confirmBody.activateNeedsApproval")
              : t(`confirmBody.${pending.kind}` as never)
          }
          confirmLabel={t(`confirmAction.${pending.kind}` as never)}
          cancelLabel={t("cancel")}
          pending={move.isPending}
          error={move.error ? <ErrorText error={move.error} /> : null}
          onConfirm={() => run(pending.kind as Transition, pending.coupon)}
        />
      ) : null}
      {pending?.kind === "duplicate" ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => (!o ? close() : undefined)}
          title={t("duplicate.title", { code: pending.coupon.code })}
          description={t("duplicate.body")}
          confirmLabel={t("duplicate.action")}
          cancelLabel={t("cancel")}
          pending={dup.isPending}
          error={dup.error ? <ErrorText error={dup.error} /> : null}
          onConfirm={() =>
            dup.mutate({ id: pending.coupon.id, code: newCode }, { onSuccess: close })
          }
        >
          <Field label={t("duplicate.code")} hint={t("form.codeHint")} required>
            {(c) => (
              <Input
                {...c}
                value={newCode}
                maxLength={20}
                onChange={(e) => setNewCode(e.target.value)}
              />
            )}
          </Field>
        </ConfirmDialog>
      ) : null}
      {pending?.kind === "delete" ? (
        <ConfirmDialog
          open
          onOpenChange={(o) => (!o ? close() : undefined)}
          title={t("delete.title", { code: pending.coupon.code })}
          description={t("delete.body")}
          confirmLabel={t("actions.delete")}
          cancelLabel={t("cancel")}
          tone="destructive"
          pending={del.isPending}
          error={del.error ? <ErrorText error={del.error} /> : null}
          onConfirm={() =>
            del.mutate(
              { id: pending.coupon.id, version: pending.coupon.version },
              { onSuccess: close },
            )
          }
        />
      ) : null}
    </section>
  );
}
