import { Alert, Button, Card, EmptyState, Skeleton, formatDateTime, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { useGoLive } from "./hooks";
import type { GoLive as GoLiveData, GoLiveGate } from "./schema";

// Go-live readiness (docs/RAZORPAY-PLAN.md S8, docs/runbooks/razorpay-cutover.md, DBSCHEMA C-203). Read only. The database says pass or fail for what it can
// know and "not checkable" for what a person must do by hand; the reason sentences come from the database in English and are shown as they are.

const GATES = [
  "paper_answers",
  "secrets_present",
  "webhook_registered",
  "mock_flag_env",
  "kms_ready",
  "mock_closed",
  "tax_rows",
  "release_config",
  "hold_transfer_config",
  "model_row",
  "provider_row",
  "kill_switches",
  "payout_modes",
  "linked_accounts",
  "recon_fresh",
  "recon_breaks",
  "recon_clean_days",
  "disputes",
  "held_unmatched",
  "provider_actions",
  "platform_invariant",
  "kyc_decrypt_bursts",
  "live_payment",
  "live_refund",
  "live_transfer",
  "card_upi_by_hand",
  "alerts_and_runbooks",
  "rollback_rehearsed",
];
const STEP = /^C\d{2}$/;

function GateRow({ g }: { g: GoLiveGate }) {
  const t = useTranslations("adminFinance");
  const known = GATES.includes(g.key);
  return (
    <li>
      <Card className="space-y-1 p-4">
        <p className="font-medium">
          <span className="mr-2 rounded border border-border px-2 py-0.5 text-xs uppercase tracking-wide">
            {t(`goLive.state.${g.state}` as never)}
          </span>
          {known ? t(`goLive.gate.${g.key}` as never) : g.key}
        </p>
        <p className="text-sm">{g.reason}</p>
        {STEP.test(g.step) ? (
          <p className="text-xs text-muted-foreground">{t("goLive.step", { step: g.step })}</p>
        ) : null}
      </Card>
    </li>
  );
}

/** The record to paste into the cutover file: one line per gate, the time and the totals. No value in it came from anywhere but this screen. */
export function goLiveText(
  d: GoLiveData,
  title: (g: GoLiveGate) => string,
  state: (s: GoLiveGate["state"]) => string,
): string {
  const lines = d.gates.map(
    (g) => `[${state(g.state)}] ${title(g)} (${g.step}): ${g.reason.replace(/\s+/g, " ")}`,
  );
  return [
    `Go-live check ${d.generated_at}: pass ${d.summary.pass}, fail ${d.summary.fail}, not checkable ${d.summary.not_checkable}`,
    ...lines,
  ].join("\n");
}

/** Admin Finance "Go-live" tab: what the database can say about the production cutover checklist, and what a person still has to do by hand. */
export function GoLive() {
  const t = useTranslations("adminFinance");
  const q = useGoLive();
  const show = useDelayed(q.isPending);
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  const d = q.data;
  const copy = async () => {
    if (!d) return;
    const text = goLiveText(
      d,
      (g) => (GATES.includes(g.key) ? t(`goLive.gate.${g.key}` as never) : g.key),
      (s) => t(`goLive.state.${s}` as never),
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied("ok");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("goLive.intro")}</p>
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : !d ? (
        show ? (
          <Skeleton className="h-32 w-full" />
        ) : null
      ) : (
        <>
          <Alert variant={d.summary.fail === 0 ? "success" : "error"}>
            {t("goLive.summary", {
              pass: d.summary.pass,
              fail: d.summary.fail,
              manual: d.summary.not_checkable,
            })}
          </Alert>
          <p className="text-xs text-muted-foreground">
            {t("goLive.asOf", { time: formatDateTime(d.generated_at, "en") })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void copy()}>
              {t("goLive.copy")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void q.refetch()}>
              {t("goLive.refresh")}
            </Button>
          </div>
          {copied === "ok" ? <Alert variant="success">{t("goLive.copied")}</Alert> : null}
          {copied === "failed" ? <Alert variant="error">{t("goLive.copyFailed")}</Alert> : null}
          <ul className="space-y-2">
            {d.gates.map((g) => (
              <GateRow key={g.key} g={g} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
