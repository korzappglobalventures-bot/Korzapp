import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  StatusChip,
  Textarea,
  cn,
  formatDateTime,
  inputClassName,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { trustErrorKey } from "./errors";
import {
  TRUST_STATUSES,
  TRUST_TYPES,
  type TrustSearch,
  type TrustStatusFilter,
  type TrustTypeFilter,
} from "./filters";
import { useFindCustomer, useOpenCase, useTrustCases } from "./hooks";
import type { TrustCase } from "./schema";

const pill = (active: boolean) =>
  cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );

function OpenCase() {
  const t = useTranslations("adminTrust");
  const navigate = useNavigate();
  const find = useFindCustomer();
  const open = useOpenCase();
  const [phone, setPhone] = useState("");
  const [type, setType] = useState<string>("cod_abuse");
  const [risk, setRisk] = useState("medium");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState(false);
  const customer = find.data?.found ? find.data : null;

  const submit = async () => {
    if (!customer) return;
    if (note.trim().length < 3) {
      setBad(true);
      return;
    }
    setBad(false);
    try {
      const c = await open.mutateAsync({
        customerId: customer.customer_id,
        type,
        risk,
        note: note.trim(),
      });
      void navigate({ to: "/trust/$caseId", params: { caseId: c.id } });
    } catch {
      /* the error shows under the form */
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("open.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("open.hint")}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          open.reset();
          find.mutate(phone);
        }}
      >
        <div className="min-w-60 flex-1">
          <Field label={t("open.phone")}>
            {(control) => (
              <Input
                {...control}
                inputMode="tel"
                autoComplete="off"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={find.isPending || phone.trim() === ""}>
          {find.isPending ? t("open.finding") : t("open.find")}
        </Button>
      </form>
      {find.isError ? (
        <Alert variant="error">{t(`errors.${trustErrorKey(find.error)}` as never)}</Alert>
      ) : null}
      {find.data && !find.data.found ? <Alert variant="info">{t("open.notFound")}</Alert> : null}
      {customer ? (
        <div className="space-y-3 rounded-md border border-border p-3">
          <p className="font-medium">
            {customer.name ?? t("open.noName")}
            <span className="ml-2 font-normal text-muted-foreground tabular-nums">
              {customer.phone}
            </span>
          </p>
          {customer.live_cases > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("open.liveCases", { count: customer.live_cases })}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <label className="space-y-1 text-sm font-medium">
              {t("open.type")}
              <select
                className={`${inputClassName} h-11 block`}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                {TRUST_TYPES.map((x) => (
                  <option key={x} value={x}>
                    {t(`type.${x}` as never)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              {t("open.risk")}
              <select
                className={`${inputClassName} h-11 block`}
                value={risk}
                onChange={(e) => setRisk(e.target.value)}
              >
                {["low", "medium", "high"].map((x) => (
                  <option key={x} value={x}>
                    {t(`risk.${x}` as never)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Field
            label={t("open.note")}
            hint={t("open.noteHint")}
            required
            {...(bad ? { error: t("errors.note_required") } : {})}
          >
            {(control) => (
              <Textarea
                {...control}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {open.isError ? (
            <Alert variant="error">{t(`errors.${trustErrorKey(open.error)}` as never)}</Alert>
          ) : null}
          <Button disabled={open.isPending} onClick={() => void submit()}>
            {open.isPending ? t("working") : t("open.submit")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Flags({ c }: { c: TrustCase }) {
  const t = useTranslations("adminTrust");
  return (
    <span className="flex flex-wrap gap-1">
      {c.cod_frozen ? (
        <span className="rounded-full border border-border px-2 py-0.5 text-xs">
          {t("flags.cod")}
        </span>
      ) : null}
      {c.reviews_suspended ? (
        <span className="rounded-full border border-border px-2 py-0.5 text-xs">
          {t("flags.reviews")}
        </span>
      ) : null}
    </span>
  );
}

function Rows({ items }: { items: TrustCase[] }) {
  const t = useTranslations("adminTrust");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (
    <ul className="space-y-2">
      {items.map((c) => (
        <li key={c.id}>
          <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
            <div className="space-y-0.5">
              <Link
                to="/trust/$caseId"
                params={{ caseId: c.id }}
                className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline"
              >
                {c.case_no}
              </Link>
              <p className="text-sm">
                {c.customer_name ?? t("open.noName")}
                <span className="ml-2 text-muted-foreground tabular-nums">{c.customer_phone}</span>
              </p>
              <p className="text-sm text-muted-foreground">
                {t(`type.${c.type}` as never)} · {formatDateTime(c.opened_at, locale)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Flags c={c} />
              <StatusChip
                machine="trust_risk"
                status={c.risk_level}
                label={t(`risk.${c.risk_level}` as never)}
              />
              <StatusChip
                machine="trust_case"
                status={c.status}
                label={t(`status.${c.status}` as never)}
              />
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}

/** /trust: the cases staff opened (migration 0206), and a form to open one by the customer's phone number. */
export function TrustView({ search }: { search: TrustSearch }) {
  const t = useTranslations("adminTrust");
  const navigate = useNavigate();
  const status: TrustStatusFilter = search.status ?? "all";
  const type: TrustTypeFilter | undefined = search.type;
  const q = useTrustCases(status === "all" ? null : status, type ?? null);
  const showSkeleton = useDelayed(q.isPending);
  const go = (next: TrustSearch) => void navigate({ to: "/trust", search: next });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = q.data?.pages[0]?.counts;

  return (
    <div className="space-y-4">
      <OpenCase />
      <div className="flex flex-wrap items-center gap-2">
        {/* The tablist holds only the tabs; the type filter is a sibling (a tablist may own only role="tab"). */}
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("tabFilterLabel")}>
          {TRUST_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              className={pill(status === s)}
              onClick={() =>
                go({ ...(s !== "all" ? { status: s } : {}), ...(type ? { type } : {}) })
              }
            >
              {t(`tabs.${s}` as never)}
              {counts && s !== "all" ? ` (${counts[s]})` : ""}
            </button>
          ))}
        </div>
        <select
          aria-label={t("typeFilter")}
          className={`${inputClassName} h-11 w-auto`}
          value={type ?? ""}
          onChange={(e) => {
            const v = TRUST_TYPES.find((x) => x === e.target.value);
            go({ ...(status !== "all" ? { status } : {}), ...(v ? { type: v } : {}) });
          }}
        >
          <option value="">{t("allTypes")}</option>
          {TRUST_TYPES.map((x) => (
            <option key={x} value={x}>
              {t(`type.${x}` as never)}
            </option>
          ))}
        </select>
      </div>
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("errorTitle")}
          hint={q.error.message === "forbidden" ? t("errors.forbidden") : t("errorHint")}
          {...(q.error.message === "forbidden"
            ? {}
            : { action: <Button onClick={() => void q.refetch()}>{t("retry")}</Button> })}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <Skeleton className="h-32 w-full" aria-busy="true" />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t("empty")} hint={t("emptyHint")} />
      ) : (
        <>
          <Rows items={items} />
          {q.hasNextPage ? (
            <Button
              variant="outline"
              disabled={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {q.isFetchingNextPage ? t("working") : t("loadMore")}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
