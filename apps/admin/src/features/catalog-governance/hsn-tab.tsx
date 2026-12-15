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
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Skeleton,
  Textarea,
  inputClassName,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useErrorText } from "./categories-tab";
import { bpsToPercent, percentToBps, startOfDayIst } from "./helpers";
import { useDecideHsn, useHsnProposals, useHsnRates, useProposeHsn, useWithdrawHsn } from "./hooks";
import type { HsnProposal } from "./schema";

function useDate() {
  const locale = useLocale();
  return (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleDateString(locale === "hi" ? "hi-IN" : "en-IN", {
          dateStyle: "medium",
          timeZone: "Asia/Kolkata",
        })
      : "—";
}

function ProposeDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const propose = useProposeHsn();
  const [code, setCode] = useState("");
  const [rate, setRate] = useState("");
  const [cess, setCess] = useState("");
  const [from, setFrom] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setError(null);
    if (!/^[0-9]{4,8}$/.test(code.trim())) return setError("codeInvalid");
    const rateBps = percentToBps(rate);
    if (rateBps === null) return setError("rateInvalid");
    const cessBps = cess.trim() === "" ? 0 : percentToBps(cess);
    if (cessBps === null) return setError("cessInvalid");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return setError("dateInvalid");
    if (source.trim().length < 3) return setError("sourceRequired");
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
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label={t("hsn.codeLabel")} hint={t("hsn.codeHint")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("hsn.rateLabel")} hint={t("hsn.rateHint")} required>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("hsn.cessLabel")} hint={t("hsn.cessHint")}>
            {(c) => (
              <Input
                {...c}
                inputMode="decimal"
                value={cess}
                onChange={(e) => setCess(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("hsn.fromLabel")} hint={t("hsn.fromHint")} required>
            {(c) => (
              <input
                {...c}
                type="date"
                className={inputClassName}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("hsn.sourceLabel")} hint={t("hsn.sourceHint")} required>
            {(c) => <Input {...c} value={source} onChange={(e) => setSource(e.target.value)} />}
          </Field>
          {error ? (
            <Alert variant="error">
              {[
                "codeInvalid",
                "rateInvalid",
                "cessInvalid",
                "dateInvalid",
                "sourceRequired",
              ].includes(error)
                ? t(`hsn.${error}`)
                : errorText(error)}
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={propose.isPending}>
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
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("hsn.rejectTitle", { code: proposal.hsn_code })}</AlertDialogTitle>
          <AlertDialogDescription>{t("hsn.rejectBody")}</AlertDialogDescription>
        </AlertDialogHeader>
        <Field label={t("reasonLabel")} hint={t("reasonHint")} required>
          {(c) => <Textarea {...c} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={decide.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (reason.trim().length < 3) return setError("reason_required");
              decide.mutate(
                { id: proposal.id, decision: "reject", reason: reason.trim() },
                { onSuccess: onClose, onError: (err) => setError(err.message) },
              );
            }}
          >
            {t("hsn.reject")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Proposals() {
  const t = useTranslations("adminCatalogGovernance");
  const errorText = useErrorText();
  const date = useDate();
  const q = useHsnProposals("pending");
  const decide = useDecideHsn();
  const withdraw = useWithdrawHsn();
  const [rejecting, setRejecting] = useState<HsnProposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onError = (e: Error) => setError(e.message);

  return (
    <section aria-labelledby="hsn-pending" className="space-y-2">
      <h3 id="hsn-pending" className="text-base font-semibold">
        {t("hsn.pendingHeading")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("hsn.pendingHint")}</p>
      {q.isPending ? <Skeleton className="h-12 w-full" /> : null}
      {q.isError ? (
        <Alert variant="error">
          {q.error.message === "forbidden" ? t("error.forbidden") : t("error.unknown")}
        </Alert>
      ) : null}
      {error ? <Alert variant="error">{errorText(error)}</Alert> : null}
      {q.data && q.data.length === 0 ? <EmptyState title={t("hsn.pendingEmpty")} /> : null}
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
                  <Button
                    variant="outline"
                    disabled={withdraw.isPending}
                    onClick={() => {
                      setError(null);
                      withdraw.mutate(p.id, { onError });
                    }}
                  >
                    {t("hsn.withdraw")}
                  </Button>
                ) : (
                  <>
                    <Button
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
                )}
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
      <h3 id="hsn-rates" className="text-base font-semibold">
        {t("hsn.ratesHeading")}
      </h3>
      <div className="flex flex-wrap gap-2">
        <Field label={t("hsn.searchLabel")}>
          {(c) => (
            <Input {...c} inputMode="numeric" value={q} onChange={(e) => setQ(e.target.value)} />
          )}
        </Field>
        <Field label={t("hsn.statusLabel")}>
          {(c) => (
            <select
              {...c}
              className={inputClassName}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t("hsn.statusAll")}</option>
              {(["active", "scheduled", "expired"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`hsn.status.${s}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {rates.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {rates.isError ? (
        <Alert variant="error">
          {rates.error.message === "forbidden" ? t("error.forbidden") : t("error.unknown")}
        </Alert>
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
                  <td className="px-3 py-2">{t(`hsn.status.${r.status}`)}</td>
                  <td className="px-3 py-2">{r.source_ref ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
      {rates.hasNextPage ? (
        <Button
          variant="outline"
          disabled={rates.isFetchingNextPage}
          onClick={() => void rates.fetchNextPage()}
        >
          {t("hsn.loadMore")}
        </Button>
      ) : null}
    </section>
  );
}

export function HsnTab() {
  const t = useTranslations("adminCatalogGovernance");
  const [proposing, setProposing] = useState(false);
  return (
    <div className="space-y-4">
      <Alert variant="info">{t("hsn.banner")}</Alert>
      <div className="flex justify-end">
        <Button onClick={() => setProposing(true)}>{t("hsn.propose")}</Button>
      </div>
      <Proposals />
      <Rates />
      {proposing ? <ProposeDialog onClose={() => setProposing(false)} /> : null}
    </div>
  );
}
