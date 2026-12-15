import { Button, Field, Input, Skeleton, Textarea } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { QueryError, SectionCard, selectClass, useDateFormat } from "./common";
import {
  AUDITOR_TYPES,
  AUDIT_RESULTS,
  DARK_PATTERNS,
  REPORT_MAX_BYTES,
  type DarkPattern,
} from "./dark-patterns";
import { useAudits, useCanRecordAudit, useRecordAudit } from "./hooks";
import type { Audit } from "./schema";

const nowYear = () => new Date().getFullYear();

function AuditRow({ a }: { a: Audit }) {
  const t = useTranslations("adminCompliance");
  const f = useDateFormat();
  const actions = a.findings.filter((x) => x.outcome === "action_needed");
  return (
    <li className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-semibold">
          {t("audit.rowTitle", {
            year: a.audit_year,
            type: t(`audit.type.${a.auditor_type}` as never),
          })}
        </h3>
        <span className="rounded-md border border-border px-2 py-0.5 text-sm font-medium">
          {t(`audit.result.${a.result}` as never)}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("audit.auditor")}</dt>
        <dd>{a.auditor_name}</dd>
        <dt className="text-muted-foreground">{t("audit.conductedOn")}</dt>
        <dd className="tabular-nums">{f.date(a.conducted_on)}</dd>
        <dt className="text-muted-foreground">{t("audit.scope")}</dt>
        <dd>{a.scope}</dd>
        <dt className="text-muted-foreground">{t("audit.report")}</dt>
        <dd>{t("audit.reportStored")}</dd>
        <dt className="text-muted-foreground">{t("audit.recordedAt")}</dt>
        <dd className="tabular-nums">
          {f.dateTime(a.recorded_at)}
          {a.recorded_by_me ? ` · ${t("audit.byYou")}` : ""}
        </dd>
      </dl>
      {actions.length > 0 ? (
        <div className="space-y-1">
          <p className="text-sm font-medium">{t("audit.actionsHeading")}</p>
          <ul className="list-disc pl-5 text-sm">
            {actions.map((x) => (
              <li key={x.pattern}>
                {t(`patterns.${x.pattern}` as never)}
                {x.note ? `: ${x.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

interface Row {
  outcome: "pass" | "action_needed";
  note: string;
}

function RecordForm() {
  const t = useTranslations("adminCompliance");
  const record = useRecordAudit();
  const [year, setYear] = useState(String(nowYear()));
  const [name, setName] = useState("");
  const [type, setType] = useState<string>("internal");
  const [date, setDate] = useState("");
  const [scope, setScope] = useState("");
  const [result, setResult] = useState<string>("pass");
  const [rows, setRows] = useState<Record<DarkPattern, Row>>(
    () =>
      Object.fromEntries(DARK_PATTERNS.map((p) => [p, { outcome: "pass", note: "" }])) as Record<
        DarkPattern,
        Row
      >,
  );
  const [report, setReport] = useState<File | null>(null);
  const [certificate, setCertificate] = useState<File | null>(null);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const pdfError = (file: File | null) =>
    file && file.type !== "application/pdf"
      ? t("audit.form.errors.pdf")
      : file && file.size > REPORT_MAX_BYTES
        ? t("audit.form.errors.size")
        : null;

  function validate(): string | null {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2024 || y > 2100) return t("audit.form.errors.year");
    if (name.trim() === "" || scope.trim() === "" || date === "")
      return t("audit.form.errors.required");
    if (!report) return t("audit.form.errors.reportRequired");
    const bad = pdfError(report) ?? pdfError(certificate);
    if (bad) return bad;
    const needing = DARK_PATTERNS.filter((p) => rows[p].outcome === "action_needed");
    if (needing.some((p) => rows[p].note.trim() === "")) return t("audit.form.errors.noteRequired");
    if ((result === "pass") === needing.length > 0) return t("audit.form.errors.resultMismatch");
    if (from !== "" && until !== "" && from > until) return t("audit.form.errors.displayed");
    return null;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setDone(false);
    const problem = validate();
    setError(problem);
    if (problem || !report) return;
    record.mutate(
      {
        year: Number(year),
        auditorName: name.trim(),
        auditorType: type,
        conductedOn: date,
        scope: scope.trim(),
        result,
        findings: DARK_PATTERNS.map((p) => ({ pattern: p, ...rows[p] })),
        report,
        certificate,
        displayedFrom: from === "" ? null : from,
        displayedUntil: until === "" ? null : until,
      },
      {
        onSuccess: () => setDone(true),
        onError: (err) =>
          setError(
            err.message === "already_recorded"
              ? t("audit.form.errors.already")
              : err.message === "forbidden"
                ? t("errorForbidden")
                : err.message === "invalid_input"
                  ? t("audit.form.errors.invalid")
                  : t("audit.form.errors.network"),
          ),
      },
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4" aria-labelledby="record-heading">
      <h3 id="record-heading" className="text-base font-semibold">
        {t("audit.form.heading")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("audit.form.hint")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("audit.form.year")} required>
          {(c) => (
            <Input
              {...c}
              inputMode="numeric"
              value={year}
              onChange={(e) => setYear(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("audit.form.type")} required>
          {(c) => (
            <select
              {...c}
              className={selectClass}
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              {AUDITOR_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`audit.type.${x}` as never)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("audit.form.auditor")} required>
          {(c) => (
            <Input {...c} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
          )}
        </Field>
        <Field label={t("audit.form.conductedOn")} required>
          {(c) => (
            <Input {...c} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          )}
        </Field>
      </div>
      <Field label={t("audit.form.scope")} required>
        {(c) => (
          <Textarea
            {...c}
            maxLength={2000}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          />
        )}
      </Field>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">{t("audit.form.patterns")}</legend>
        <ul className="space-y-3">
          {DARK_PATTERNS.map((p) => (
            <li key={p} className="grid gap-2 sm:grid-cols-[14rem_10rem_1fr] sm:items-end">
              <span className="text-sm font-medium">{t(`patterns.${p}` as never)}</span>
              <Field label={t("audit.form.outcome")} className="sm:space-y-1">
                {(c) => (
                  <select
                    {...c}
                    className={selectClass}
                    value={rows[p].outcome}
                    onChange={(e) =>
                      setRows((r) => ({
                        ...r,
                        [p]: { ...r[p], outcome: e.target.value as Row["outcome"] },
                      }))
                    }
                  >
                    <option value="pass">{t("audit.outcome.pass")}</option>
                    <option value="action_needed">{t("audit.outcome.action_needed")}</option>
                  </select>
                )}
              </Field>
              <Field label={t("audit.form.note")} className="sm:space-y-1">
                {(c) => (
                  <Input
                    {...c}
                    maxLength={1000}
                    value={rows[p].note}
                    onChange={(e) =>
                      setRows((r) => ({ ...r, [p]: { ...r[p], note: e.target.value } }))
                    }
                  />
                )}
              </Field>
            </li>
          ))}
        </ul>
      </fieldset>
      <Field label={t("audit.form.result")} required>
        {(c) => (
          <select
            {...c}
            className={selectClass}
            value={result}
            onChange={(e) => setResult(e.target.value)}
          >
            {AUDIT_RESULTS.map((x) => (
              <option key={x} value={x}>
                {t(`audit.result.${x}` as never)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("audit.form.report")} hint={t("audit.form.reportHint")} required>
          {(c) => (
            <Input
              {...c}
              type="file"
              accept="application/pdf"
              onChange={(e) => setReport(e.target.files?.[0] ?? null)}
            />
          )}
        </Field>
        <Field label={t("audit.form.certificate")} hint={t("audit.form.certificateHint")}>
          {(c) => (
            <Input
              {...c}
              type="file"
              accept="application/pdf"
              onChange={(e) => setCertificate(e.target.files?.[0] ?? null)}
            />
          )}
        </Field>
        <Field label={t("audit.form.displayedFrom")}>
          {(c) => (
            <Input {...c} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          )}
        </Field>
        <Field label={t("audit.form.displayedUntil")}>
          {(c) => (
            <Input {...c} type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
          )}
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">{t("audit.form.appendOnly")}</p>
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-sm font-medium text-success">
          {t("audit.form.saved")}
        </p>
      ) : null}
      <Button type="submit" disabled={record.isPending}>
        {record.isPending ? t("audit.form.saving") : t("audit.form.submit")}
      </Button>
    </form>
  );
}

export function AuditSection() {
  const t = useTranslations("adminCompliance");
  const q = useAudits();
  const can = useCanRecordAudit();
  return (
    <SectionCard heading={t("audit.heading")} hint={t("audit.hint")}>
      {q.isPending ? <Skeleton className="h-32 w-full" /> : null}
      {q.error ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : null}
      {q.data && q.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("audit.none")}</p>
      ) : null}
      {q.data && q.data.length > 0 ? (
        <ul className="space-y-3" aria-label={t("audit.listLabel")}>
          {q.data.map((a) => (
            <AuditRow key={a.id} a={a} />
          ))}
        </ul>
      ) : null}
      <p className="text-sm text-muted-foreground">{t("audit.notPublic")}</p>
      {can.data ? (
        <RecordForm />
      ) : can.isSuccess ? (
        <p className="text-sm">{t("audit.viewOnly")}</p>
      ) : null}
    </SectionCard>
  );
}
