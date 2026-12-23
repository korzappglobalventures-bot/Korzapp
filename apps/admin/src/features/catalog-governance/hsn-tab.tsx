import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FormMessage,
  Input,
  Select,
  Skeleton,
  StatusChip,
  Textarea,
  focusFirstInvalid,
  formatDate,
} from "@korza/ui";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskLoadError, DeskQueryError } from "../shell/admin-page";
import { usePermissions } from "../shell/use-nav-access";
import { useErrorText } from "./categories-tab";
import { bpsToPercent, percentToBps, startOfDayIst } from "./helpers";
import { useDecideHsn, useHsnProposals, useHsnRates, useProposeHsn, useWithdrawHsn } from "./hooks";
import type { HsnProposal } from "./schema";

function useDate() {
  const locale = useLocale() === "hi" ? "hi" : "en";
  return (iso: string | null) => (iso ? formatDate(iso, locale) : "—");
}

type ProposeField = "code" | "rate" | "cess" | "from" | "source";
const FIELD_ERRORS: Record<string, ProposeField> = {
  codeInvalid: "code",
  rateInvalid: "rate",
  cessInvalid: "cess",
  dateInvalid: "from",
  sourceRequired: "source",
};

function ProposeDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const propose = useProposeHsn();
  const formRef = useRef<HTMLFormElement>(null);
  const [code, setCode] = useState("");
  const [rate, setRate] = useState("");
  const [cess, setCess] = useState("");
  const [from, setFrom] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const field = error ? FIELD_ERRORS[error] : undefined;
  const fieldError = (f: ProposeField) =>
    field === f && error ? t(`hsn.${error}` as never) : undefined;

  useEffect(() => {
    if (attempt > 0 && field) focusFirstInvalid(formRef.current);
  }, [attempt, field]);

  const fail = (key: string) => {
    setError(key);
    setAttempt((n) => n + 1);
  };

  const submit = () => {
    setError(null);
    if (!/^[0-9]{4,8}$/.test(code.trim())) return fail("codeInvalid");
    const rateBps = percentToBps(rate);
    if (rateBps === null) return fail("rateInvalid");
    const cessBps = cess.trim() === "" ? 0 : percentToBps(cess);
    if (cessBps === null) return fail("cessInvalid");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return fail("dateInvalid");
    if (source.trim().length < 3) return fail("sourceRequired");
    propose.mutate(
      {
        code: code.trim(),
        rateBps,
        cessBps,
        validFrom: startOfDayIst(from),
        sourceRef: source.trim(),
      },
      { onSuccess: onClose, onError: (e) => setError(e.message) },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("hsn.proposeTitle")}</DialogTitle>
        </DialogHeader>
        <form
          ref={formRef}
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("hsn.codeLabel")}
            hint={t("hsn.codeHint")}
            error={fieldError("code")}
            required
          >
            {(c) => (
              <Input
                {...c}
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("hsn.rateLabel")}
            hint={t("hsn.rateHint")}
            error={fieldError("rate")}
            required
          >
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("hsn.cessLabel")} hint={t("hsn.cessHint")} error={fieldError("cess")}>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={cess}
                onChange={(e) => setCess(e.target.value)}
              />
            )}
          </Field>
          <Field
            label={t("hsn.fromLabel")}
            hint={t("hsn.fromHint")}
            error={fieldError("from")}
            required
          >
            {(c) => (
              <Input {...c} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            )}
          </Field>
          <Field
            label={t("hsn.sourceLabel")}
            hint={t("hsn.sourceHint")}
            error={fieldError("source")}
            required
          >
            {(c) => <Input {...c} value={source} onChange={(e) => setSource(e.target.value)} />}
          </Field>
          {error && !field ? <FormMessage tone="error">{errorText(error)}</FormMessage> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={propose.isPending}>
              {t("hsn.submitProposal")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ proposal, onClose }: { proposal: HsnProposal; onClose: () => void }) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const decide = useDecideHsn();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("hsn.rejectTitle", { code: proposal.hsn_code })}
      description={t("hsn.rejectBody")}
      confirmLabel={t("hsn.rejectConfirm")}
      cancelLabel={t("cancel")}
      tone="destructive"
      pending={decide.isPending}
      error={error ? errorText(error) : null}
      onConfirm={() => {
        setError(null);
        if (reason.trim().length < 3) {
          setReasonError(true);
          reasonRef.current?.focus();
          return;
        }
        decide.mutate(
          { id: proposal.id, decision: "reject", reason: reason.trim() },
          { onSuccess: onClose, onError: (err) => setError(err.message) },
        );
      }}
    >
      <Field
        label={t("reasonLabel")}
        hint={t("reasonHint")}
        error={reasonError ? t("categories.reasonRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            ref={reasonRef}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(false);
            }}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function Proposals() {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const date = useDate();
  const perms = usePermissions(["hsn.approve"]);
  const q = useHsnProposals("pending");
  const decide = useDecideHsn();
  const withdraw = useWithdrawHsn();
  const [rejecting, setRejecting] = useState<HsnProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => setError(e.message);
  const canDecide = perms.has("hsn.approve");

  return (
    <section aria-labelledby="hsn-pending" className="space-y-2">
      <h2 id="hsn-pending" className="text-base font-semibold">
        {t("hsn.pendingHeading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("hsn.pendingHint")}</p>
      {q.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("hsn.pendingLoadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      ) : null}
      {error ? <FormMessage tone="error">{errorText(error)}</FormMessage> : null}
      {q.data && q.data.length === 0 ? (
        <EmptyState title={t("hsn.pendingEmpty")} className="py-6" />
      ) : null}
      <ul className="space-y-2">
        {(q.data ?? []).map((p) => (
          <li key={p.id}>
            <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
              <div className="space-y-0.5 text-sm">
                <p className="font-medium tabular-nums">
                  {p.hsn_code} · {bpsToPercent(p.rate_bps)}
                  {p.cess_bps > 0 ? ` + ${t("hsn.cessWord")} ${bpsToPercent(p.cess_bps)}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {t("hsn.startsOn", { date: date(p.valid_from) })} · {p.source_ref}
                  {p.mine ? ` · ${t("hsn.yours")}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                {p.mine ? (
                  <ConfirmDialog
                    trigger={<Button variant="outline">{t("hsn.withdraw")}</Button>}
                    title={t("hsn.withdrawTitle", { code: p.hsn_code })}
                    description={t("hsn.withdrawBody")}
                    confirmLabel={t("hsn.withdrawConfirm")}
                    cancelLabel={t("hsn.keepProposal")}
                    tone="destructive"
                    error={error ? errorText(error) : null}
                    onConfirm={() => {
                      setError(null);
                      return withdraw.mutateAsync(p.id).catch((e: Error) => {
                        onError(e);
                        throw e;
                      });
                    }}
                  />
                ) : canDecide ? (
                  <>
                    <Button
                      variant="outline"
                      loading={decide.isPending && decide.variables?.id === p.id}
                      disabled={decide.isPending}
                      onClick={() => {
                        setError(null);
                        decide.mutate({ id: p.id, decision: "approve", reason: null }, { onError });
                      }}
                    >
                      {t("hsn.approve")}
                    </Button>
                    <Button variant="outline" onClick={() => setRejecting(p)}>
                      {t("hsn.reject")}
                    </Button>
                  </>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {rejecting ? <RejectDialog proposal={rejecting} onClose={() => setRejecting(null)} /> : null}
    </section>
  );
}

function Rates() {
  const t = useTranslations("adminCatalogGovernance");
  const date = useDate();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const query = /^[0-9]{1,8}$/.test(q.trim()) ? q.trim() : null;
  const rates = useHsnRates(query, status || null);
  const items = rates.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="hsn-rates" className="space-y-2">
      <h2 id="hsn-rates" className="text-base font-semibold">
        {t("hsn.ratesHeading")}
      </h2>
      <div className="flex flex-wrap items-start gap-4">
        <Field label={t("hsn.searchLabel")} className="w-full max-w-xs">
          {(c) => (
            <Input {...c} inputMode="numeric" value={q} onChange={(e) => setQ(e.target.value)} />
          )}
        </Field>
        <Field label={t("hsn.statusLabel")} className="w-full max-w-xs">
          {(c) => (
            <Select {...c} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">{t("hsn.statusAll")}</option>
              {(["active", "scheduled", "expired"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`hsn.status.${s}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {rates.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {rates.isError && !rates.data ? (
        <DeskQueryError
          error={rates.error}
          title={t("hsn.ratesLoadError")}
          onRetry={() => void rates.refetch()}
          retrying={rates.isRefetching}
        />
      ) : null}
      {rates.data && items.length === 0 ? (
        <EmptyState title={t("hsn.ratesEmpty")} hint={t("hsn.ratesEmptyHint")} />
      ) : null}
      {items.length > 0 ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("hsn.tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                {(["code", "rate", "cess", "from", "to", "status", "source"] as const).map((c) => (
                  <th key={c} scope="col" className="px-3 py-2 font-medium">
                    {t(`hsn.columns.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
                    {r.hsn_code}
                  </th>
                  <td className="px-3 py-2 tabular-nums">{bpsToPercent(r.rate_bps)}</td>
                  <td className="px-3 py-2 tabular-nums">{bpsToPercent(r.cess_bps)}</td>
                  <td className="px-3 py-2">{date(r.valid_from)}</td>
                  <td className="px-3 py-2">
                    {r.valid_to ? date(r.valid_to) : t("hsn.openEnded")}
                  </td>
                  <td className="px-3 py-2">
                    <StatusChip
                      machine="hsn_rate"
                      status={r.status}
                      label={t(`hsn.status.${r.status}`)}
                    />
                  </td>
                  <td className="px-3 py-2">{r.source_ref ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {items.length > 0 ? (
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t("hsn.showing", { count: items.length })}
          </p>
          {rates.isFetchNextPageError ? <DeskLoadError title={t("hsn.loadMoreFailed")} /> : null}
          {rates.hasNextPage ? (
            <Button
              variant="outline"
              loading={rates.isFetchingNextPage}
              onClick={() => void rates.fetchNextPage()}
            >
              {t("hsn.loadMore")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export function HsnTab() {
  const t = useTranslations("adminCatalogGovernance");
  const perms = usePermissions(["hsn.edit"]);
  const [proposing, setProposing] = useState(false);
  return (
    <div className="space-y-6">
      <Alert variant="info">{t("hsn.banner")}</Alert>
      {perms.has("hsn.edit") ? (
        <div className="flex justify-end">
          <Button onClick={() => setProposing(true)}>{t("hsn.propose")}</Button>
        </div>
      ) : null}
      <Proposals />
      <Rates />
      {proposing ? <ProposeDialog onClose={() => setProposing(false)} /> : null}
    </div>
  );
}
