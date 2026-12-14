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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { formatPaise } from "@korza/shared";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  DARK_PATTERNS,
  getLatestAudit,
  listAuditLog,
  listErasureRequests,
  listPolicyVersions,
  type AuditLogEntry,
  type AuditResult,
  type DarkPatternAudit,
  type ErasureRequest,
  type PolicyVersionRow,
} from "./mock";

const LOCALE = "en" as const;
const SECTIONS = ["audit", "policies", "log"] as const;
type Section = (typeof SECTIONS)[number];
const AUDIT_RESULTS: AuditResult[] = ["pass", "pass_with_actions", "fail"];
const ERASE_PHRASE = "ERASE";

function SectionHeading({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold">{children}</h2>;
}

/** The mandatory-reason confirmation shared with every other desk's `ConfirmActionDialog`, used
 * here for logging a new dark-pattern audit (not a dangerous toggle, so no typed phrase). */
function ConfirmActionDialog({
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
  const t = useTranslations("adminCompliance");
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
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showError ? t("reasonRequired") : undefined}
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
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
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
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** DESIGN.md section 3.7: a typed confirmation for a dangerous action, on top of the usual
 * mandatory reason. The user must type `confirmPhrase` exactly before Confirm is accepted. */
function TypedConfirmActionDialog({
  open,
  title,
  description,
  confirmPhrase,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmPhrase: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminCompliance");
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [showTypedError, setShowTypedError] = useState(false);
  const [showReasonError, setShowReasonError] = useState(false);

  const reset = () => {
    setTyped("");
    setReason("");
    setShowTypedError(false);
    setShowReasonError(false);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          reset();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("typedConfirmLabel", { phrase: confirmPhrase })}
          error={showTypedError ? t("typedConfirmRequired", { phrase: confirmPhrase }) : undefined}
          required
        >
          {(c) => (
            <Input
              {...c}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setShowTypedError(false);
              }}
            />
          )}
        </Field>
        <Field
          label={t("reasonLabel")}
          hint={t("reasonHint")}
          error={showReasonError ? t("reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowReasonError(false);
              }}
            />
          )}
        </Field>
        <p className="text-sm text-muted-foreground">{t("makerCheckerNote")}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              const typedTrimmed = typed.trim();
              const reasonTrimmed = reason.trim();
              let blocked = false;
              if (typedTrimmed !== confirmPhrase) {
                setShowTypedError(true);
                blocked = true;
              }
              if (reasonTrimmed === "") {
                setShowReasonError(true);
                blocked = true;
              }
              if (blocked) return;
              onConfirm(reasonTrimmed);
              reset();
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AuditSection() {
  const t = useTranslations("adminCompliance");
  const [audit, setAudit] = useState<DarkPatternAudit>(() => getLatestAudit());
  const [logOpen, setLogOpen] = useState(false);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionHeading>{t("audit.heading")}</SectionHeading>
        <Button variant="outline" onClick={() => setLogOpen(true)}>
          {t("audit.logNewAudit")}
        </Button>
      </div>
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip
            machine="dark_pattern_audit"
            status={audit.result}
            label={t(`audit.result.${audit.result}`)}
          />
          <span className="text-sm text-muted-foreground">
            {t("audit.conductedBy", { auditor: audit.auditorName, year: audit.auditYear })}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">{audit.scope}</p>
        {audit.certificateRef ? (
          <p className="text-sm">
            {t("audit.certificateDisplayed", {
              from: formatDateTime(audit.displayedFrom ?? audit.conductedOn, LOCALE),
              until: formatDateTime(audit.displayedUntil ?? audit.conductedOn, LOCALE),
            })}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("audit.noCertificate")}</p>
        )}
        <ul className="grid gap-1 sm:grid-cols-2">
          {DARK_PATTERNS.map((pattern) => {
            const finding = audit.findings.find((f) => f.pattern === pattern);
            const outcome = finding?.outcome ?? "pass";
            return (
              <li key={pattern} className="flex items-center justify-between gap-2 text-sm">
                <span>{t(`audit.pattern.${pattern}`)}</span>
                <span
                  className={cn(
                    "font-medium",
                    outcome === "action_needed" ? "text-destructive" : "text-success",
                  )}
                >
                  {t(`audit.outcome.${outcome}`)}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>

      <Dialog open={logOpen} onOpenChange={setLogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("audit.logDialogTitle")}</DialogTitle>
          </DialogHeader>
          <LogAuditForm
            onClose={() => setLogOpen(false)}
            onSave={(next) => {
              setAudit(next);
              setLogOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}

function LogAuditForm({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (audit: DarkPatternAudit) => void;
}) {
  const t = useTranslations("adminCompliance");
  const [auditorName, setAuditorName] = useState("");
  const [scope, setScope] = useState("");
  const [result, setResult] = useState<AuditResult>("pass");
  const [showError, setShowError] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const canSubmit = auditorName.trim() !== "" && scope.trim() !== "";

  return (
    <>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) {
            setShowError(true);
            return;
          }
          setConfirmOpen(true);
        }}
      >
        <Field
          label={t("audit.form.auditorName")}
          error={showError && auditorName.trim() === "" ? t("audit.form.required") : undefined}
          required
        >
          {(c) => (
            <Input
              {...c}
              value={auditorName}
              onChange={(e) => {
                setAuditorName(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <Field
          label={t("audit.form.scope")}
          error={showError && scope.trim() === "" ? t("audit.form.required") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <Field label={t("audit.form.result")}>
          {(c) => (
            <select
              {...c}
              value={result}
              onChange={(e) => setResult(e.target.value as AuditResult)}
              className="h-11 w-full rounded-md border border-input bg-background px-3 text-base"
            >
              {AUDIT_RESULTS.map((r) => (
                <option key={r} value={r}>
                  {t(`audit.result.${r}`)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <DialogFooter>
          <Button type="submit">{t("audit.form.continue")}</Button>
        </DialogFooter>
      </form>
      <ConfirmActionDialog
        open={confirmOpen}
        title={t("audit.logConfirmTitle")}
        description={t("audit.logConfirmBody")}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={(reason) => {
          const now = new Date();
          onSave({
            id: crypto.randomUUID(),
            auditYear: now.getUTCFullYear(),
            auditorName: auditorName.trim(),
            auditorType: "internal",
            conductedOn: now.toISOString().slice(0, 10),
            scope: scope.trim(),
            result,
            findings:
              result === "pass"
                ? DARK_PATTERNS.map((pattern) => ({
                    pattern,
                    outcome: "pass",
                    note: "No instance found in the audited scope.",
                  }))
                : DARK_PATTERNS.map((pattern, i) => ({
                    pattern,
                    outcome: i === 0 ? "action_needed" : "pass",
                    note: i === 0 ? reason : "No instance found in the audited scope.",
                  })),
            reportRef: `private/compliance/audits/${now.getUTCFullYear()}/report.pdf`,
            certificateRef:
              result === "fail"
                ? null
                : `public/compliance/certificates/${now.getUTCFullYear()}.pdf`,
            displayedFrom: result === "fail" ? null : now.toISOString().slice(0, 10),
            displayedUntil: result === "fail" ? null : now.toISOString().slice(0, 10),
            signedOffBy: "You (Admin)",
          });
          setConfirmOpen(false);
          onClose();
        }}
      />
    </>
  );
}

function PoliciesSection() {
  const t = useTranslations("adminCompliance");
  const [policies] = useState<PolicyVersionRow[]>(() => listPolicyVersions());
  const [erasures, setErasures] = useState<ErasureRequest[]>(() => listErasureRequests());
  const [approveId, setApproveId] = useState<string | null>(null);

  const approve = (id: string, _reason: string) => {
    setErasures((prev) =>
      prev.map((r) =>
        r.id === id ? { ...r, status: "completed", completedAt: new Date().toISOString() } : r,
      ),
    );
    setApproveId(null);
  };

  const target = erasures.find((r) => r.id === approveId) ?? null;

  return (
    <section className="space-y-6">
      <div className="space-y-3">
        <SectionHeading>{t("policies.heading")}</SectionHeading>
        <Card className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("policies.tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("policies.columns.policy")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("policies.columns.version")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("policies.columns.effectiveFrom")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("policies.columns.locales")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("policies.columns.materialChange")}
                </th>
              </tr>
            </thead>
            <tbody>
              {policies.map((p) => (
                <tr key={p.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {t(`policies.key.${p.policyKey}`)}
                  </th>
                  <td className="px-3 py-2 tabular-nums">{p.version}</td>
                  <td className="px-3 py-2 tabular-nums">
                    {formatDateTime(p.effectiveFrom, LOCALE)}
                  </td>
                  <td className="px-3 py-2">{p.localesAvailable.join(", ")}</td>
                  <td className="px-3 py-2">
                    {p.materialChange
                      ? t("policies.materialChangeYes")
                      : t("policies.materialChangeNo")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <ul className="space-y-2 md:hidden">
          {policies.map((p) => (
            <li key={p.id}>
              <Card className="space-y-1 p-3 text-sm">
                <p className="font-medium">{t(`policies.key.${p.policyKey}`)}</p>
                <p className="text-muted-foreground tabular-nums">
                  {t("policies.versionLine", { version: p.version })} ·{" "}
                  {formatDateTime(p.effectiveFrom, LOCALE)}
                </p>
                <p>{p.localesAvailable.join(", ")}</p>
              </Card>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3">
        <SectionHeading>{t("erasure.heading")}</SectionHeading>
        <Card className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("erasure.tableLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("erasure.columns.user")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("erasure.columns.requestedAt")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("erasure.columns.status")}
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t("erasure.columns.action")}
                </th>
              </tr>
            </thead>
            <tbody>
              {erasures.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {r.userMasked}
                  </th>
                  <td className="px-3 py-2 tabular-nums">
                    {formatDateTime(r.requestedAt, LOCALE)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-col gap-1">
                      <StatusChip
                        machine="erasure_request"
                        status={r.status}
                        label={t(`erasure.status.${r.status}`)}
                      />
                      {r.blockedReason ? (
                        <span className="text-xs text-muted-foreground">
                          {t(`erasure.blockedReason.${r.blockedReason}`)}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {r.status === "pending" ? (
                      <Button variant="outline" size="sm" onClick={() => setApproveId(r.id)}>
                        {t("erasure.approveAction")}
                      </Button>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <ul className="space-y-2 md:hidden">
          {erasures.map((r) => (
            <li key={r.id}>
              <Card className="space-y-1 p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{r.userMasked}</p>
                  <StatusChip
                    machine="erasure_request"
                    status={r.status}
                    label={t(`erasure.status.${r.status}`)}
                  />
                </div>
                <p className="text-muted-foreground tabular-nums">
                  {formatDateTime(r.requestedAt, LOCALE)}
                </p>
                {r.blockedReason ? (
                  <p className="text-xs text-muted-foreground">
                    {t(`erasure.blockedReason.${r.blockedReason}`)}
                  </p>
                ) : null}
                {r.status === "pending" ? (
                  <Button variant="outline" size="sm" onClick={() => setApproveId(r.id)}>
                    {t("erasure.approveAction")}
                  </Button>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      </div>

      <TypedConfirmActionDialog
        open={target !== null}
        title={t("erasure.approveConfirmTitle")}
        description={t("erasure.approveConfirmBody")}
        confirmPhrase={ERASE_PHRASE}
        onCancel={() => setApproveId(null)}
        onConfirm={(reason) => target && approve(target.id, reason)}
      />
    </section>
  );
}

function AuditLogEntryRow({ entry, onOpen }: { entry: AuditLogEntry; onOpen: () => void }) {
  const t = useTranslations("adminCompliance");
  return (
    <tr className="border-b border-border last:border-0">
      <th scope="row" className="px-3 py-2 text-left font-medium tabular-nums">
        {formatDateTime(entry.at, LOCALE)}
      </th>
      <td className="px-3 py-2">{t(`log.kind.${entry.kind}`)}</td>
      <td className="px-3 py-2">{entry.summary}</td>
      <td className="px-3 py-2">
        <button
          type="button"
          onClick={onOpen}
          className="rounded-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("log.viewDetail")}
        </button>
      </td>
    </tr>
  );
}

function AuditLogDetailSheet({
  entry,
  onClose,
}: {
  entry: AuditLogEntry | null;
  onClose: () => void;
}) {
  const t = useTranslations("adminCompliance");
  return (
    <Sheet open={entry !== null} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{entry ? t(`log.kind.${entry.kind}`) : t("log.heading")}</SheetTitle>
          <SheetDescription>{t("mockNote")}</SheetDescription>
        </SheetHeader>
        {entry?.priorPrice ? (
          <Card className="space-y-1 p-3 text-sm">
            <p className="font-medium">{entry.priorPrice.productName}</p>
            <p>{t("log.mrpLine", { value: formatPaise(entry.priorPrice.mrpPaise, LOCALE) })}</p>
            <p>
              {t("log.sellingPriceLine", {
                value: formatPaise(entry.priorPrice.sellingPricePaise, LOCALE),
              })}
            </p>
            <p>
              {t("log.lowestPriceLine", {
                value: formatPaise(entry.priorPrice.lowestPrice30dPaise, LOCALE),
              })}
            </p>
          </Card>
        ) : null}
        {entry?.rankingChange ? (
          <Card className="space-y-1 p-3 text-sm">
            <p className="font-medium tabular-nums">
              {t("log.versionLine", { version: entry.rankingChange.version })}
            </p>
            <p>{entry.rankingChange.parametersSummary}</p>
            <p className="tabular-nums">
              {t("log.paidLabelsLine", { count: entry.rankingChange.paidLabelsCount })}
            </p>
            <p>{t("log.approvedByLine", { by: entry.rankingChange.approvedBy })}</p>
          </Card>
        ) : null}
        <SheetFooter>
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("log.close")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

const LOG_PAGE_SIZE = 5;

function AuditLogSection() {
  const t = useTranslations("adminCompliance");
  const { items } = listAuditLog(0, LOG_PAGE_SIZE);
  const [openEntry, setOpenEntry] = useState<AuditLogEntry | null>(null);

  return (
    <section className="space-y-3">
      <SectionHeading>{t("log.heading")}</SectionHeading>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("log.tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("log.columns.at")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("log.columns.kind")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("log.columns.summary")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("log.columns.action")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((entry) => (
              <AuditLogEntryRow key={entry.id} entry={entry} onOpen={() => setOpenEntry(entry)} />
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((entry) => (
          <li key={entry.id}>
            <Card className="space-y-1 p-3 text-sm">
              <p className="font-medium">{t(`log.kind.${entry.kind}`)}</p>
              <p>{entry.summary}</p>
              <p className="text-muted-foreground tabular-nums">
                {formatDateTime(entry.at, LOCALE)}
              </p>
              <button
                type="button"
                onClick={() => setOpenEntry(entry)}
                className="min-h-11 content-center font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t("log.viewDetail")}
              </button>
            </Card>
          </li>
        ))}
      </ul>
      <AuditLogDetailSheet entry={openEntry} onClose={() => setOpenEntry(null)} />
    </section>
  );
}

export function ComplianceView() {
  const t = useTranslations("adminCompliance");
  const [section, setSection] = useState<Section>("audit");

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label={t("sectionTabsLabel")} className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            className={cn(
              "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
              section === s
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background",
            )}
          >
            {t(`sectionTabs.${s}`)}
          </button>
        ))}
      </div>
      {section === "audit" ? <AuditSection /> : null}
      {section === "policies" ? <PoliciesSection /> : null}
      {section === "log" ? <AuditLogSection /> : null}
    </div>
  );
}
