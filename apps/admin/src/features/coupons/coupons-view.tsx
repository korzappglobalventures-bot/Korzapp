import {
  Alert,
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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Skeleton,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";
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
const rupees = (p: number | null) => (p === null ? "-" : formatPaise(p, LOCALE));
const checkboxClass = "size-5 rounded border-border accent-primary";
const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminCoupons");
  if (!error) return null;
  const code = mapCouponsError(error);
  const missing =
    code === "not_complete" && error instanceof CouponsApiError && error.details
      ? error.details
          .split(",")
          .map((m) => t(`missing.${m}` as never))
          .join(", ")
      : "";
  return (
    <Alert variant="error">
      {t(`errors.${code}` as never)}
      {missing ? ` ${missing}` : ""}
    </Alert>
  );
}

function StateChip({ c }: { c: Coupon }) {
  const t = useTranslations("adminCoupons");
  return (
    <span className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 text-sm font-medium">
      {t(`state.${c.state}` as never)}
    </span>
  );
}

function summary(c: Coupon): string {
  const off = c.kind === "percent" ? `${bpsToPercent(c.value_bps)}%` : rupees(c.value_paise);
  const cap =
    c.kind === "percent" && c.max_discount_paise ? ` (max ${rupees(c.max_discount_paise)})` : "";
  return `${off}${cap}`;
}

/** A reason is always required for pause, resume, end and reject: it is kept in the audit trail. */
function ReasonDialog({
  title,
  body,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: string;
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
    <AlertDialog open onOpenChange={(o) => (!o ? onCancel() : undefined)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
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
        <ErrorLine error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              if (bad) setShow(true);
              else onConfirm(reason.trim());
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
              <select
                {...c}
                className={selectClass}
                value={f.kind}
                onChange={(e) => set("kind", e.target.value as FormState["kind"])}
              >
                <option value="percent">{t("form.kindPercent")}</option>
                <option value="flat">{t("form.kindFlat")}</option>
              </select>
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
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className={checkboxClass}
              checked={f.firstOrderOnly}
              onChange={(e) => set("firstOrderOnly", e.target.checked)}
            />
            {t("form.firstOrderOnly")}
          </label>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              className={checkboxClass}
              checked={f.autoApply}
              onChange={(e) => set("autoApply", e.target.checked)}
            />
            {t("form.autoApply")}
          </label>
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
        {q.isError ? <ErrorLine error={q.error} /> : null}
        {c ? (
          <div className="space-y-3 text-sm">
            <dl className="grid grid-cols-2 gap-2">
              <dt className="text-muted-foreground">{t("detail.budget")}</dt>
              <dd>
                {rupees(c.used_paise)} / {rupees(c.budget_paise)}
              </dd>
              <dt className="text-muted-foreground">{t("detail.perUser")}</dt>
              <dd>{c.per_user_limit ?? "-"}</dd>
              <dt className="text-muted-foreground">{t("detail.minOrder")}</dt>
              <dd>{rupees(c.min_order_paise)}</dd>
              <dt className="text-muted-foreground">{t("detail.window")}</dt>
              <dd>
                {c.valid_from ? formatDateTime(c.valid_from, LOCALE) : "-"} to{" "}
                {c.valid_to ? formatDateTime(c.valid_to, LOCALE) : "-"}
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
                  <span>{r.order_no ?? "-"}</span>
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
                  {formatDateTime(h.at, LOCALE)} ·{" "}
                  {t(`action.${h.action.replace("coupon.", "")}` as never)}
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
      <div className="flex flex-wrap items-end gap-3">
        <div role="tablist" aria-label={t("tabs.label")} className="flex flex-wrap gap-2">
          {(["all", ...COUPON_STATES] as const).map((s) => (
            <Button
              key={s}
              role="tab"
              aria-selected={state === s}
              size="sm"
              variant={state === s ? "default" : "outline"}
              onClick={() => setState(s)}
            >
              {t(`tabs.${s}` as never)}
              {s !== "all" && list.data ? ` (${list.data.counts[s]})` : ""}
            </Button>
          ))}
        </div>
        <div className="min-w-48 flex-1">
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

      {list.isError ? <ErrorLine error={list.error} /> : null}
      {list.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {list.data && list.data.items.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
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
                      ? ` · ${t("row.until", { date: formatDateTime(c.valid_to, LOCALE) })}`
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
                    {a.activate ? (
                      <Button size="sm" onClick={() => setPending({ kind: "activate", coupon: c })}>
                        {t("actions.activate")}
                      </Button>
                    ) : null}
                    {a.approve ? (
                      <Button size="sm" onClick={() => setPending({ kind: "approve", coupon: c })}>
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
                        variant="destructive"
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
                        variant="destructive"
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
          busy={move.isPending}
          error={move.error}
          onCancel={close}
          onConfirm={(reason) => run(pending.action, pending.coupon, reason)}
        />
      ) : null}
      {pending?.kind === "activate" || pending?.kind === "approve" ? (
        <AlertDialog open onOpenChange={(o) => (!o ? close() : undefined)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {(t as Translate)(`confirmTitle.${pending.kind}`, { code: pending.coupon.code })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {pending.kind === "activate" && pending.coupon.needs_approval
                  ? t("confirmBody.activateNeedsApproval")
                  : t(`confirmBody.${pending.kind}` as never)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <ErrorLine error={move.error} />
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                disabled={move.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  run(pending.kind as Transition, pending.coupon);
                }}
              >
                {t("confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
      {pending?.kind === "duplicate" ? (
        <AlertDialog open onOpenChange={(o) => (!o ? close() : undefined)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("duplicate.title", { code: pending.coupon.code })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t("duplicate.body")}</AlertDialogDescription>
            </AlertDialogHeader>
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
            <ErrorLine error={dup.error} />
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                disabled={dup.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  dup.mutate({ id: pending.coupon.id, code: newCode }, { onSuccess: close });
                }}
              >
                {t("confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
      {pending?.kind === "delete" ? (
        <AlertDialog open onOpenChange={(o) => (!o ? close() : undefined)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {t("delete.title", { code: pending.coupon.code })}
              </AlertDialogTitle>
              <AlertDialogDescription>{t("delete.body")}</AlertDialogDescription>
            </AlertDialogHeader>
            <ErrorLine error={del.error} />
            <AlertDialogFooter>
              <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
              <AlertDialogAction
                disabled={del.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  del.mutate(
                    { id: pending.coupon.id, version: pending.coupon.version },
                    { onSuccess: close },
                  );
                }}
              >
                {t("confirm")}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </section>
  );
}
