import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  Select,
  Skeleton,
  Textarea,
  formatDateTime,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import {
  useConfigHistory,
  useConfigKeys,
  useConfigList,
  useConfigProposals,
  useDecide,
  usePropose,
  useWithdraw,
} from "./hooks";
import { REASON_MAX, REASON_MIN, formatValue, infoFor, mapConfigError, parseValue } from "./model";
import type { ConfigRow, KeyInfo, Proposal, RowStatus } from "./schema";

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminWave3Ops");
  if (!error) return null;
  return <Alert variant="error">{t(`config.errors.${mapConfigError(error)}`)}</Alert>;
}

function ReasonField({
  label,
  value,
  onChange,
  showError,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  showError: boolean;
}) {
  const t = useTranslations("adminWave3Ops");
  return (
    <Field
      label={label}
      hint={t("config.reasonHint", { min: REASON_MIN })}
      error={
        showError && value.trim().length < REASON_MIN
          ? t("config.reasonShort", { min: REASON_MIN })
          : undefined
      }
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

function ValueText({ value }: { value: unknown }) {
  const t = useTranslations("adminWave3Ops");
  const text = formatValue(value);
  return text === "" ? (
    <span className="text-muted-foreground">{t("config.notSet")}</span>
  ) : (
    <code className="break-all">{text}</code>
  );
}

/* ---------- propose ---------- */

function ProposeForm({ keys }: { keys: KeyInfo[] }) {
  const t = useTranslations("adminWave3Ops");
  const propose = usePropose();
  const [key, setKey] = useState("");
  const [action, setAction] = useState<"set" | "end">("set");
  const [raw, setRaw] = useState("");
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [done, setDone] = useState(false);
  const [open, setOpen] = useState(false);

  const info = infoFor(keys, key);
  const parsed = info && action === "set" ? parseValue(info, raw) : null;
  const keyBad = key.trim() !== "" && !info;
  const valueOk = action === "end" || (parsed?.ok ?? false);
  const reasonOk = reason.trim().length >= REASON_MIN;
  const ready = info !== null && valueOk && reasonOk;

  const reset = () => {
    setKey("");
    setRaw("");
    setReason("");
    setAction("set");
    setShowErrors(false);
    propose.reset();
  };

  return (
    <section aria-labelledby="config-propose" className="space-y-3">
      <h2 id="config-propose" className="text-lg font-semibold">
        {t("config.propose.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("config.propose.intro")}</p>
      {done ? <Alert variant="success">{t("config.propose.done")}</Alert> : null}
      <Card className="space-y-3 p-4">
        <Field
          label={t("config.propose.keyLabel")}
          hint={t("config.propose.keyHint")}
          error={
            keyBad
              ? t("config.propose.keyUnknown")
              : showErrors && key.trim() === ""
                ? t("config.propose.keyRequired")
                : undefined
          }
          required
        >
          {(c) => (
            <>
              <Input
                {...c}
                list="config-key-options"
                value={key}
                autoComplete="off"
                onChange={(e) => {
                  setKey(e.target.value);
                  setDone(false);
                }}
              />
              <datalist id="config-key-options">
                {keys.map((k) => (
                  <option key={k.key} value={k.key} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label={t("config.propose.actionLabel")}>
          {(c) => (
            <Select
              {...c}
              value={action}
              onChange={(e) => setAction(e.target.value as "set" | "end")}
            >
              <option value="set">{t("config.propose.actionSet")}</option>
              <option value="end">{t("config.propose.actionEnd")}</option>
            </Select>
          )}
        </Field>
        {action === "set" && info ? (
          <ValueInput
            info={info}
            raw={raw}
            setRaw={setRaw}
            error={
              showErrors && parsed && !parsed.ok
                ? t(`config.propose.value.${parsed.error}`)
                : undefined
            }
          />
        ) : null}
        {action === "end" ? (
          <p className="text-sm text-muted-foreground">{t("config.propose.endNote")}</p>
        ) : null}
        <ReasonField
          label={t("config.reasonLabel")}
          value={reason}
          onChange={setReason}
          showError={showErrors}
        />
        <ConfirmDialog
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) propose.reset();
          }}
          trigger={
            <Button
              onClick={(e) => {
                if (!ready) {
                  e.preventDefault();
                  setShowErrors(true);
                  return;
                }
                setDone(false);
              }}
            >
              {t("config.propose.send")}
            </Button>
          }
          title={t("config.propose.confirmTitle", { key: key.trim() })}
          description={
            action === "end"
              ? t("config.propose.confirmEnd")
              : t("config.propose.confirmSet", {
                  value: parsed?.ok ? formatValue(parsed.value) : "",
                })
          }
          confirmLabel={t("config.propose.send")}
          pendingLabel={t("config.working")}
          cancelLabel={t("config.goBack")}
          pending={propose.isPending}
          error={propose.error ? t(`config.errors.${mapConfigError(propose.error)}`) : null}
          onConfirm={async () => {
            if (!ready) return;
            await propose.mutateAsync({
              key: key.trim(),
              action,
              value: parsed?.ok ? parsed.value : null,
              reason: reason.trim(),
            });
            setDone(true);
            reset();
            setOpen(false);
          }}
        />
      </Card>
    </section>
  );
}

function ValueInput({
  info,
  raw,
  setRaw,
  error,
}: {
  info: KeyInfo;
  raw: string;
  setRaw: (v: string) => void;
  error?: string | undefined;
}) {
  const t = useTranslations("adminWave3Ops");
  const label = t("config.propose.valueLabel");
  const hint = t(`config.propose.hint.${info.kind === "number" ? info.value_type : info.kind}`);
  return (
    <Field label={label} hint={hint} error={error} required>
      {(c) =>
        info.kind === "boolean" || (info.kind === "text" && info.allowed) ? (
          <Select {...c} value={raw} onChange={(e) => setRaw(e.target.value)}>
            <option value="">{t("config.propose.choose")}</option>
            {(info.kind === "boolean" ? ["true", "false"] : (info.allowed ?? [])).map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </Select>
        ) : info.kind === "list" ? (
          <Textarea {...c} value={raw} onChange={(e) => setRaw(e.target.value)} />
        ) : (
          <Input
            {...c}
            value={raw}
            inputMode={info.kind === "number" ? "numeric" : undefined}
            onChange={(e) => setRaw(e.target.value)}
          />
        )
      }
    </Field>
  );
}

/* ---------- waiting for a second person ---------- */

function DecisionDialog({ proposal, approve }: { proposal: Proposal; approve: boolean }) {
  const t = useTranslations("adminWave3Ops");
  const decide = useDecide();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const needReason = !approve;
  const bad = needReason && reason.trim().length < REASON_MIN;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setReason("");
          setShowError(false);
          decide.reset();
        }
      }}
      trigger={
        <Button variant={approve ? "default" : "outline"}>
          {t(approve ? "config.pending.approve" : "config.pending.reject")}
        </Button>
      }
      title={t(approve ? "config.pending.approveTitle" : "config.pending.rejectTitle", {
        key: proposal.key,
      })}
      description={
        proposal.action === "end"
          ? t("config.pending.endSummary")
          : t("config.pending.setSummary", { value: formatValue(proposal.value) })
      }
      confirmLabel={t(approve ? "config.pending.approve" : "config.pending.reject")}
      pendingLabel={t("config.working")}
      cancelLabel={t("config.goBack")}
      tone={approve ? "default" : "destructive"}
      pending={decide.isPending}
      error={decide.error ? t(`config.errors.${mapConfigError(decide.error)}`) : null}
      onConfirm={async () => {
        if (bad) {
          setShowError(true);
          throw new Error("invalid_input_local");
        }
        await decide.mutateAsync({
          id: proposal.id,
          approve,
          reason: reason.trim() === "" ? null : reason.trim(),
        });
      }}
    >
      {approve && proposal.stale ? (
        <Alert variant="error">{t("config.pending.staleNote")}</Alert>
      ) : null}
      <ReasonField
        label={needReason ? t("config.reasonLabel") : t("config.pending.optionalNote")}
        value={reason}
        onChange={setReason}
        showError={showError && needReason}
      />
    </ConfirmDialog>
  );
}

function PendingRow({ p }: { p: Proposal }) {
  const t = useTranslations("adminWave3Ops");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const withdraw = useWithdraw();
  return (
    <li>
      <Card className="space-y-2 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <code className="font-semibold">{p.key}</code>
          <span className="text-sm text-muted-foreground">
            {t("config.pending.by", { name: p.proposed_by_name })} ·{" "}
            {formatDateTime(p.proposed_at, locale)}
          </span>
        </div>
        <p>
          {p.action === "end" ? (
            t("config.pending.endLine")
          ) : (
            <>
              {t("config.pending.setLine")} <ValueText value={p.value} />
            </>
          )}
          {" · "}
          {t("config.pending.currentLine")} <ValueText value={p.current_value} />
        </p>
        <p className="text-sm">{p.reason}</p>
        {p.stale ? <Alert variant="error">{t("config.pending.staleNote")}</Alert> : null}
        <div className="flex flex-wrap gap-2">
          {p.can_decide ? (
            <>
              <DecisionDialog proposal={p} approve />
              <DecisionDialog proposal={p} approve={false} />
            </>
          ) : null}
          {p.can_withdraw ? (
            <Button
              variant="outline"
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate(p.id)}
            >
              {t("config.pending.withdraw")}
            </Button>
          ) : null}
          {p.mine && !p.can_decide ? (
            <span className="text-sm text-muted-foreground">{t("config.pending.needsOther")}</span>
          ) : null}
        </div>
        <ErrorLine error={withdraw.error} />
      </Card>
    </li>
  );
}

function Pending() {
  const t = useTranslations("adminWave3Ops");
  const q = useConfigProposals("pending");
  return (
    <section aria-labelledby="config-pending" className="space-y-3">
      <h2 id="config-pending" className="text-lg font-semibold">
        {t("config.pending.heading")}
      </h2>
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("config.loadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          headingLevel={3}
        />
      ) : null}
      {q.data && q.data.items.length === 0 ? (
        <p className="text-muted-foreground">{t("config.pending.empty")}</p>
      ) : null}
      <ul className="space-y-3">
        {q.data?.items.map((p) => (
          <PendingRow key={p.id} p={p} />
        ))}
      </ul>
    </section>
  );
}

/* ---------- values and history ---------- */

function History({ keyName }: { keyName: string }) {
  const t = useTranslations("adminWave3Ops");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useConfigHistory(keyName, true);
  if (q.isLoading) return <Skeleton className="h-16 w-full" />;
  if (q.isError) return <ErrorLine error={q.error} />;
  const d = q.data;
  if (!d) return null;
  return (
    <div className="space-y-2 text-sm">
      <h4 className="font-semibold">{t("config.history.rows")}</h4>
      <ul className="space-y-1">
        {d.rows.map((r) => (
          <li key={r.id}>
            <ValueText value={r.value} /> · {t(`config.status.${r.status}`)} ·{" "}
            {formatDateTime(r.valid_from, locale)}
            {r.valid_to ? ` → ${formatDateTime(r.valid_to, locale)}` : ""} ·{" "}
            {t("config.history.setBy", {
              maker: r.created_by_name,
              checker: r.approved_by_name ?? "-",
            })}
            {r.reason ? ` · ${r.reason}` : ""}
          </li>
        ))}
        {d.rows.length === 0 ? (
          <li className="text-muted-foreground">{t("config.history.noRows")}</li>
        ) : null}
      </ul>
      <h4 className="font-semibold">{t("config.history.proposals")}</h4>
      <ul className="space-y-1">
        {d.proposals.map((p) => (
          <li key={p.id}>
            {t(`config.proposalStatus.${p.status}`)} ·{" "}
            {p.action === "end" ? t("config.pending.endLine") : <ValueText value={p.value} />} ·{" "}
            {t("config.pending.by", { name: p.proposed_by_name })} ·{" "}
            {formatDateTime(p.proposed_at, locale)}
            {p.decision_reason ? ` · ${p.decision_reason}` : ""}
          </li>
        ))}
        {d.proposals.length === 0 ? (
          <li className="text-muted-foreground">{t("config.history.noProposals")}</li>
        ) : null}
      </ul>
    </div>
  );
}

function ValueRow({ row }: { row: ConfigRow }) {
  const t = useTranslations("adminWave3Ops");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const [show, setShow] = useState(false);
  return (
    <li>
      <Card className="space-y-2 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <code className="font-semibold">{row.key}</code>
          <span className="text-sm">{t(`config.status.${row.status}`)}</span>
        </div>
        <p>
          <ValueText value={row.value} />
        </p>
        <p className="text-sm text-muted-foreground">
          {formatDateTime(row.valid_from, locale)}
          {row.valid_to ? ` → ${formatDateTime(row.valid_to, locale)}` : ""}
          {" · "}
          {row.status === "not_approved"
            ? t("config.notApprovedNote")
            : t("config.history.setBy", {
                maker: row.created_by_name,
                checker: row.approved_by_name ?? "-",
              })}
        </p>
        {!row.known ? (
          <p className="text-sm text-muted-foreground">{t("config.unknownNote")}</p>
        ) : null}
        <Button variant="ghost" aria-expanded={show} onClick={() => setShow((v) => !v)}>
          {t(show ? "config.history.hide" : "config.history.show")}
        </Button>
        {show ? <History keyName={row.key} /> : null}
      </Card>
    </li>
  );
}

function Values() {
  const t = useTranslations("adminWave3Ops");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<RowStatus | "">("");
  const q = useConfigList(search, status === "" ? null : status);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <section aria-labelledby="config-values" className="space-y-3">
      <h2 id="config-values" className="text-lg font-semibold">
        {t("config.values.heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("config.values.intro")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("config.values.search")}>
          {(c) => <Input {...c} value={search} onChange={(e) => setSearch(e.target.value)} />}
        </Field>
        <Field label={t("config.values.status")}>
          {(c) => (
            <Select
              {...c}
              value={status}
              onChange={(e) => setStatus(e.target.value as RowStatus | "")}
            >
              <option value="">{t("config.values.all")}</option>
              <option value="in_force">{t("config.status.in_force")}</option>
              <option value="ended">{t("config.status.ended")}</option>
              <option value="not_approved">{t("config.status.not_approved")}</option>
            </Select>
          )}
        </Field>
      </div>
      {q.isLoading ? <Skeleton className="h-24 w-full" /> : null}
      {q.isError ? (
        <DeskQueryError
          error={q.error}
          title={t("config.loadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
          headingLevel={3}
        />
      ) : null}
      {q.data && rows.length === 0 ? (
        <p className="text-muted-foreground">{t("config.values.empty")}</p>
      ) : null}
      <ul className="space-y-3">
        {rows.map((r) => (
          <ValueRow key={r.id} row={r} />
        ))}
      </ul>
      {q.hasNextPage ? (
        <Button
          variant="outline"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {t("config.values.more")}
        </Button>
      ) : null}
    </section>
  );
}

export function ConfigView() {
  const t = useTranslations("adminWave3Ops");
  const keys = useConfigKeys();
  if (keys.isLoading) return <Skeleton className="h-96 w-full" />;
  if (keys.isError)
    return (
      <DeskQueryError
        error={keys.error}
        title={t("config.loadError")}
        onRetry={() => void keys.refetch()}
        retrying={keys.isFetching}
      />
    );
  return (
    <div className="space-y-8">
      <Alert variant="info">{t("config.notice")}</Alert>
      <Pending />
      <ProposeForm keys={keys.data ?? []} />
      <Values />
    </div>
  );
}
