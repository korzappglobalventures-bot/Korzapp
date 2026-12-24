import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  FilterPills,
  Input,
  Select,
  Skeleton,
  StatusChip,
  Textarea,
  focusFirstInvalid,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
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

const DASH = "—";
const ROW_LINK =
  "inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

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
  const caseForm = useRef<HTMLDivElement>(null);
  const customer = find.data?.found ? find.data : null;

  const submit = async () => {
    if (!customer) return;
    if (note.trim().length < 3) {
      setBad(true);
      requestAnimationFrame(() => focusFirstInvalid(caseForm.current));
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
        <div className="w-full max-w-64">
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
        <div ref={caseForm} className="space-y-3 rounded-md border border-border p-3">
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
            <Field label={t("open.type")} className="w-full max-w-64">
              {(control) => (
                <Select {...control} value={type} onChange={(e) => setType(e.target.value)}>
                  {TRUST_TYPES.map((x) => (
                    <option key={x} value={x}>
                      {t(`type.${x}` as never)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t("open.risk")} className="w-full max-w-64">
              {(control) => (
                <Select {...control} value={risk} onChange={(e) => setRisk(e.target.value)}>
                  {["low", "medium", "high"].map((x) => (
                    <option key={x} value={x}>
                      {t(`risk.${x}` as never)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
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
          <Button loading={open.isPending} onClick={() => void submit()}>
            {t("open.submit")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Flags({ c }: { c: TrustCase }) {
  const t = useTranslations("adminTrust");
  if (!c.cod_frozen && !c.reviews_suspended)
    return <span className="text-muted-foreground">{DASH}</span>;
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

function useCaseText() {
  const t = useTranslations("adminTrust");
  return {
    type: (v: string) => (t.has(`type.${v}` as never) ? t(`type.${v}` as never) : t("type.other")),
    risk: (v: string) => (t.has(`risk.${v}` as never) ? t(`risk.${v}` as never) : t("unknown")),
    status: (v: string) =>
      t.has(`status.${v}` as never) ? t(`status.${v}` as never) : t("unknown"),
  };
}

function Rows({ items }: { items: TrustCase[] }) {
  const t = useTranslations("adminTrust");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const x = useCaseText();
  const chips = (c: TrustCase) => (
    <>
      <StatusChip machine="trust_risk" status={c.risk_level} label={x.risk(c.risk_level)} />
      <StatusChip machine="trust_case" status={c.status} label={x.status(c.status)} />
    </>
  );
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              {(["case", "customer", "type", "opened", "restrictions", "status"] as const).map(
                (col) => (
                  <th key={col} scope="col" className="px-3 py-2 font-medium">
                    {t(`columns.${col}`)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {items.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left">
                  <Link to="/trust/$caseId" params={{ caseId: c.id }} className={ROW_LINK}>
                    {c.case_no}
                  </Link>
                </th>
                <td className="px-3 py-2">
                  {c.customer_name ?? t("open.noName")}
                  <span className="block text-muted-foreground tabular-nums">
                    {c.customer_phone ?? DASH}
                  </span>
                </td>
                <td className="px-3 py-2">{x.type(c.type)}</td>
                <td className="px-3 py-2 tabular-nums">{formatDateTime(c.opened_at, locale)}</td>
                <td className="px-3 py-2">
                  <Flags c={c} />
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap gap-1">{chips(c)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((c) => (
          <li key={c.id}>
            <Card className="space-y-1 p-3">
              <Link to="/trust/$caseId" params={{ caseId: c.id }} className={ROW_LINK}>
                {c.case_no}
              </Link>
              <p className="text-sm">
                {c.customer_name ?? t("open.noName")}
                <span className="ml-2 text-muted-foreground tabular-nums">
                  {c.customer_phone ?? DASH}
                </span>
              </p>
              <p className="text-sm text-muted-foreground">
                {x.type(c.type)} · {formatDateTime(c.opened_at, locale)}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {c.cod_frozen || c.reviews_suspended ? <Flags c={c} /> : null}
                {chips(c)}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

/** /trust: the cases staff opened (migration 0206), and a form to open one by the customer's phone number. */
export function TrustView({ search }: { search: TrustSearch }) {
  const t = useTranslations("adminTrust");
  const c = useTranslations("common.adminStates");
  const navigate = useNavigate();
  const status: TrustStatusFilter = search.status ?? "all";
  const type: TrustTypeFilter | undefined = search.type;
  const q = useTrustCases(status === "all" ? null : status, type ?? null);
  const showSkeleton = useDelayed(q.isPending);
  const go = (next: TrustSearch) => void navigate({ to: "/trust", search: next });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = q.data?.pages[0]?.counts;

  const filtered = status !== "all" || type !== undefined;

  return (
    <div className="space-y-4">
      <OpenCase />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <FilterPills
          label={t("tabFilterLabel")}
          options={TRUST_STATUSES.map((s) => ({
            value: s,
            label: t(`tabs.${s}` as never),
            count: counts && s !== "all" ? counts[s] : undefined,
          }))}
          value={status}
          onValueChange={(s) =>
            go({ ...(s !== "all" ? { status: s } : {}), ...(type ? { type } : {}) })
          }
        />
        <Field label={t("typeFilter")} className="w-full max-w-64">
          {(control) => (
            <Select
              {...control}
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
            </Select>
          )}
        </Field>
      </div>
      {q.isError && !q.data ? (
        <DeskQueryError
          error={q.error}
          title={t("errorTitle")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
      ) : q.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton
            ? [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)
            : null}
        </div>
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState
            title={t("emptyFiltered")}
            hint={t("emptyFilteredHint")}
            secondaryAction={
              <Button variant="outline" onClick={() => go({})}>
                {c("clearFilters")}
              </Button>
            }
          />
        ) : (
          <EmptyState title={t("empty")} hint={t("emptyHint")} />
        )
      ) : (
        <>
          <Rows items={items} />
          <div className="flex flex-col items-center gap-2">
            <p className="text-sm text-muted-foreground" role="status">
              {t("showing", { count: items.length })}
            </p>
            {q.hasNextPage ? (
              <Button
                variant="outline"
                loading={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                {t("loadMore")}
              </Button>
            ) : null}
            {q.isFetchNextPageError ? (
              <p role="alert" className="text-sm text-destructive">
                {t("loadMoreFailed")}
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
