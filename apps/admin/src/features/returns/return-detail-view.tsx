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
  Field,
  NotFoundState,
  Select,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusChip,
  Textarea,
  buttonVariants,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { formatPaise } from "@korza/shared";
import { useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskForbidden, DeskLoadError } from "../shell/admin-page";
import { evidenceUrl } from "./api";
import { REASON_MAX, REASON_MIN } from "./filters";
import {
  useDecideClaim,
  useDecideReturn,
  useMarkPickedUp,
  useRetryRefund,
  useReturnDetail,
} from "./hooks";
import { RiderPickupSection } from "./rider-pickup";
import { useReturnStatusLabel, useWhen } from "./returns-view";
import type { ReturnDetail } from "./schema";

type ErrorKey =
  "forbidden" | "notFound" | "invalidState" | "invalidInput" | "reasonRequired" | "network";
type ClaimErrorKey = ErrorKey | "claimCashOrder" | "claimAlreadyDecided";

export function mapError(error: unknown): ErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "invalid_input":
      return "invalidInput";
    case "reason_required":
      return "reasonRequired";
  }
  return "network";
}

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  );
}

/** The reason is always required (3 to 300 characters, the database's own limit). */
function ConfirmActionDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  mode,
  defaultMode,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description: ReactNode;
  /** Names the act ("Reject return"), never a bare "Confirm". */
  confirmLabel: string;
  /** Reject paints the confirm button red (wave 1 T2). */
  destructive?: boolean;
  /** Accept only: how the item comes back. */
  mode: boolean;
  defaultMode: "pickup" | "dropoff";
  onCancel: () => void;
  onConfirm: (reason: string, mode: "pickup" | "dropoff") => void;
}) {
  const t = useTranslations("adminReturns");
  const [reason, setReason] = useState("");
  const [chosen, setChosen] = useState<"pickup" | "dropoff">(defaultMode);
  const [showError, setShowError] = useState(false);
  const reset = () => {
    setReason("");
    setShowError(false);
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
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {mode ? (
          <Field label={t("actions.modeLabel")}>
            {(c) => (
              <Select
                {...c}
                value={chosen}
                onChange={(e) => setChosen(e.target.value === "dropoff" ? "dropoff" : "pickup")}
              >
                <option value="pickup">{t("choice.pickup")}</option>
                <option value="dropoff">{t("choice.dropoff")}</option>
              </Select>
            )}
          </Field>
        ) : null}
        <Field
          label={t("actions.reasonLabel")}
          hint={t("actions.reasonHint", { min: REASON_MIN, max: REASON_MAX })}
          error={showError ? t("actions.reasonRequired", { min: REASON_MIN }) : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              maxLength={REASON_MAX}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant={destructive ? "destructive" : "default"}
            onClick={(e) => {
              const trimmed = reason.trim();
              if (trimmed.length < REASON_MIN) {
                e.preventDefault();
                setShowError(true);
                return;
              }
              onConfirm(trimmed, chosen);
              reset();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type Flow = "accept" | "overrule" | "reject" | "pickedUp" | "retry";

/** The only things staff can do in this slice (api.admin_return_decide): answer for the seller, or overrule a rejection. */
function ActionsPanel({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const decide = useDecideReturn(d.return_id);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<ErrorKey | null>(null);
  const markPicked = useMarkPickedUp(d.return_id);
  const retry = useRetryRefund(d.return_id);
  const busy = decide.isPending || markPicked.isPending || retry.isPending;
  const defaultMode = d.customer_choice === "dropoff" ? "dropoff" : "pickup";

  const run = async (decision: "accept" | "reject", reason: string, mode: "pickup" | "dropoff") => {
    setError(null);
    setSaved(null);
    try {
      await decide.mutateAsync({
        id: d.return_id,
        decision,
        mode: decision === "accept" ? mode : null,
        reason,
      });
      setSaved(decision === "reject" ? "rejected" : "accepted");
    } catch (e) {
      setError(mapError(e));
    }
  };

  const runPickedUp = async (reason: string) => {
    setError(null);
    setSaved(null);
    try {
      await markPicked.mutateAsync({ id: d.return_id, reason });
      setSaved("pickedUp");
    } catch (e) {
      setError(mapError(e));
    }
  };

  const runRetry = async () => {
    setError(null);
    setSaved(null);
    try {
      const r = await retry.mutateAsync(d.return_id);
      setSaved(r.manualRequired ? "manual" : "refundAsked");
    } catch (e) {
      setError(mapError(e));
    }
  };

  const canAnswer = d.can_decide && d.status === "return_requested";
  const canOverrule = d.can_decide && d.status === "pickup_rejected";
  const otherActions = d.can_mark_picked_up || d.can_retry_refund;
  // The server only says can_decide (returns.manage AND a state that needs an answer). A state that needs an answer
  // without can_decide means this person may read returns but not answer them; any other state needs no answer.
  const needsAnswer = d.status === "return_requested" || d.status === "pickup_rejected";
  const close = () => setFlow(null);
  return (
    <div className="space-y-3">
      {saved === "manual" ? (
        <Alert variant="info">{t("actions.manualRequired")}</Alert>
      ) : saved ? (
        <Alert variant="success">{t(`actions.saved.${saved}` as never)}</Alert>
      ) : null}
      {error ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
      {canAnswer ? (
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => setFlow("accept")}>
            {t("actions.accept")}
          </Button>
          {/* The refusal sits apart from the accept (red only in its dialog). */}
          <Button
            variant="outline"
            className="sm:ms-auto"
            disabled={busy}
            onClick={() => setFlow("reject")}
          >
            {t("actions.reject")}
          </Button>
        </div>
      ) : canOverrule ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{t("actions.overruleNote")}</p>
          <Button disabled={busy} onClick={() => setFlow("overrule")}>
            {t("actions.overrule")}
          </Button>
        </div>
      ) : otherActions ? null : (
        <p className="text-sm text-muted-foreground">
          {needsAnswer && !d.can_decide ? t("actions.cannot") : t("actions.none")}
        </p>
      )}
      {d.can_mark_picked_up || d.can_retry_refund ? (
        <div className="flex flex-wrap gap-2">
          {d.can_mark_picked_up ? (
            <Button variant="outline" disabled={busy} onClick={() => setFlow("pickedUp")}>
              {t("actions.pickedUp")}
            </Button>
          ) : null}
          {d.can_retry_refund ? (
            <Button variant="outline" disabled={busy} onClick={() => setFlow("retry")}>
              {t("actions.retryRefund")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ConfirmActionDialog
        open={flow === "pickedUp"}
        title={t("actions.pickedUpTitle")}
        description={t("actions.pickedUpBody")}
        confirmLabel={t("actions.pickedUpConfirm")}
        mode={false}
        defaultMode={defaultMode}
        onCancel={close}
        onConfirm={(reason) => {
          close();
          void runPickedUp(reason);
        }}
      />
      <AlertDialog open={flow === "retry"} onOpenChange={(next) => !next && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("actions.retryTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("actions.retryBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                close();
                void runRetry();
              }}
            >
              {t("actions.retryConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <ConfirmActionDialog
        open={flow === "accept" || flow === "overrule"}
        title={flow === "overrule" ? t("actions.overruleTitle") : t("actions.acceptTitle")}
        description={flow === "overrule" ? t("actions.overruleBody") : t("actions.acceptBody")}
        confirmLabel={flow === "overrule" ? t("actions.overrule") : t("actions.acceptConfirm")}
        mode
        defaultMode={defaultMode}
        onCancel={close}
        onConfirm={(reason, mode) => {
          close();
          void run("accept", reason, mode);
        }}
      />
      <ConfirmActionDialog
        open={flow === "reject"}
        title={t("actions.rejectTitle")}
        description={t("actions.rejectBody")}
        confirmLabel={t("actions.rejectConfirm")}
        destructive
        mode={false}
        defaultMode={defaultMode}
        onCancel={close}
        onConfirm={(reason, mode) => {
          close();
          void run("reject", reason, mode);
        }}
      />
    </div>
  );
}

/** One customer photo: a link that lives one minute is asked for when the person clicks, and shown here. */
function Photo({ path, n }: { path: string; n: number }) {
  const t = useTranslations("adminReturns");
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const show = async () => {
    setState("loading");
    try {
      setUrl(await evidenceUrl(path));
      setState("idle");
    } catch {
      setState("failed");
    }
  };
  return (
    <li className="space-y-1">
      <Button variant="outline" disabled={state === "loading"} onClick={() => void show()}>
        {url ? t("photos.reload", { n }) : t("photos.show", { n })}
      </Button>
      {state === "failed" ? <Alert variant="error">{t("photos.failed")}</Alert> : null}
      {url ? (
        <img
          src={url}
          alt={t("photos.alt", { n })}
          className="max-h-80 w-auto max-w-full rounded-md border border-border"
        />
      ) : null}
    </li>
  );
}

function PickupBlock({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const when = useWhen();
  if (!d.pickup) return <p className="text-sm text-muted-foreground">{t("pickup.none")}</p>;
  return (
    <Card className="space-y-1 p-3 text-sm">
      <p>{t(`pickup.${d.pickup.kind}`, { at: when(d.pickup.at) })}</p>
      <p className="text-muted-foreground">
        {d.pickup.gps ? t("pickup.withGps") : t("pickup.noGps")}
      </p>
    </Card>
  );
}

function QcBlock({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const when = useWhen();
  if (!d.qc) return <p className="text-sm text-muted-foreground">{t("qc.none")}</p>;
  const outcome = d.qc.outcome === "pass" || d.qc.outcome === "fail" ? d.qc.outcome : null;
  return (
    <Card className="p-3">
      <dl className="divide-y divide-border">
        <Row
          label={t("qc.result")}
          value={outcome ? t(`qc.outcome.${outcome}`) : humaniseCode(d.qc.outcome)}
        />
        <Row label={t("qc.restocked")} value={String(d.qc.restocked)} />
        <Row label={t("qc.recorded")} value={when(d.qc.at)} />
      </dl>
      {d.qc.notes ? (
        <p className="mt-2 whitespace-pre-line text-sm">
          <span className="text-muted-foreground">{t("qc.notes")} </span>
          {d.qc.notes}
        </p>
      ) : null}
    </Card>
  );
}

const REFUND_STATES = ["none", "initiated", "pending", "processed", "failed", "manual"];

function RefundBlock({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const when = useWhen();
  const none = t("detail.none");
  const r = d.refund;
  if (!r || r.state === "none") {
    return <p className="text-sm text-muted-foreground">{t("refund.none")}</p>;
  }
  return (
    <Card className="p-3">
      <dl className="divide-y divide-border">
        <Row
          label={t("refund.state")}
          value={
            REFUND_STATES.includes(r.state)
              ? t(`refund.states.${r.state}` as never)
              : humaniseCode(r.state)
          }
        />
        <Row
          label={t("refund.amount")}
          value={r.amount_paise != null ? formatPaise(r.amount_paise, locale) : none}
        />
        <Row label={t("refund.due")} value={r.due_at ? when(r.due_at) : none} />
        <Row
          label={t("refund.trigger")}
          value={
            r.trigger === "pickup" || r.trigger === "qc" ? t(`refund.triggers.${r.trigger}`) : none
          }
        />
        <Row label={t("refund.processed")} value={r.processed_at ? when(r.processed_at) : none} />
      </dl>
    </Card>
  );
}

const BEARERS = ["seller", "platform"] as const;

/** Staff decision on a claim (api.admin_return_decide_claim). Refund needs a cost bearer; a denial sends none. Who may decide beyond the permission is [TBD, client]. */
function ClaimPanel({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const decideClaim = useDecideClaim(d.return_id);
  const [decision, setDecision] = useState<"refund" | "deny">("refund");
  const [bearer, setBearer] = useState<"seller" | "platform" | "">("");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<ClaimErrorKey | null>(null);
  const [saved, setSaved] = useState<"refund" | "deny" | null>(null);
  const trimmed = reason.trim();
  const valid =
    trimmed.length >= REASON_MIN &&
    (decision === "deny" || bearer === "seller" || bearer === "platform");

  const send = async () => {
    setError(null);
    setSaved(null);
    try {
      await decideClaim.mutateAsync({
        id: d.return_id,
        decision,
        costBearer: decision === "refund" && bearer !== "" ? bearer : null,
        reason: trimmed,
      });
      setSaved(decision);
    } catch (e) {
      const key = mapError(e);
      const cash = d.payment_method === "cod";
      setError(key === "invalidState" ? (cash ? "claimCashOrder" : "claimAlreadyDecided") : key);
    }
  };

  return (
    <div className="space-y-3">
      {saved ? <Alert variant="success">{t(`claim.saved.${saved}`)}</Alert> : null}
      {error ? <Alert variant="error">{t(`errors.${error}`)}</Alert> : null}
      <p className="text-sm text-muted-foreground">{t("claim.panelNote")}</p>
      <Field label={t("claim.decisionLabel")}>
        {(c) => (
          <Select
            {...c}
            value={decision}
            onChange={(e) => {
              setDecision(e.target.value === "deny" ? "deny" : "refund");
              setShowError(false);
            }}
          >
            <option value="refund">{t("claim.decision.refund")}</option>
            <option value="deny">{t("claim.decision.deny")}</option>
          </Select>
        )}
      </Field>
      {decision === "refund" ? (
        <Field
          label={t("claim.bearerLabel")}
          hint={t("claim.bearerHint")}
          error={showError && bearer === "" ? t("claim.bearerRequired") : undefined}
          required
        >
          {(c) => (
            <Select
              {...c}
              value={bearer}
              onChange={(e) => {
                setBearer(
                  e.target.value === "seller" || e.target.value === "platform"
                    ? e.target.value
                    : "",
                );
                setShowError(false);
              }}
            >
              <option value="">{t("claim.bearerChoose")}</option>
              {BEARERS.map((b) => (
                <option key={b} value={b}>
                  {t(`claim.bearer.${b}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}
      <Field
        label={t("actions.reasonLabel")}
        hint={t("actions.reasonHint", { min: REASON_MIN, max: REASON_MAX })}
        error={
          showError && trimmed.length < REASON_MIN
            ? t("actions.reasonRequired", { min: REASON_MIN })
            : undefined
        }
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => {
              setReason(e.target.value);
              setShowError(false);
            }}
          />
        )}
      </Field>
      <Button
        disabled={decideClaim.isPending}
        onClick={() => {
          if (!valid) setShowError(true);
          else setConfirming(true);
        }}
      >
        {t("claim.decide")}
      </Button>
      <AlertDialog open={confirming} onOpenChange={(next) => !next && setConfirming(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(`claim.confirmTitle.${decision}`)}</AlertDialogTitle>
            <AlertDialogDescription>
              {decision === "refund" && bearer !== ""
                ? t(`claim.confirmBody.refund.${bearer}`)
                : t("claim.confirmBody.deny")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant={decision === "deny" ? "destructive" : "default"}
              onClick={() => {
                setConfirming(false);
                void send();
              }}
            >
              {t(`claim.confirmLabel.${decision}`)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ClaimBlock({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const when = useWhen();
  const c = d.claim;
  if (!c) return <p className="text-sm text-muted-foreground">{t("claim.none")}</p>;
  return (
    <Card className="space-y-2 p-3">
      <dl className="divide-y divide-border">
        <Row label={t("claim.decisionLabel")} value={t(`claim.decision.${c.decision}`)} />
        {c.cost_bearer ? (
          <Row label={t("claim.bearerLabel")} value={t(`claim.bearer.${c.cost_bearer}`)} />
        ) : null}
        <Row label={t("claim.at")} value={when(c.at)} />
      </dl>
      <p className="whitespace-pre-line text-sm">
        <span className="text-muted-foreground">{t("claim.reason")} </span>
        {c.reason}
      </p>
    </Card>
  );
}

function Body({ d }: { d: ReturnDetail }) {
  const t = useTranslations("adminReturns");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const statusLabel = useReturnStatusLabel();
  const when = useWhen();
  const none = t("detail.none");
  const reasonText = (l: ReturnDetail["lines"][number]) =>
    l.reason?.[locale] ?? l.reason?.en ?? humaniseCode(l.reason_code);
  return (
    <div className="space-y-6">
      <Section
        heading={
          <span className="flex flex-wrap items-center gap-2">
            <StatusChip machine="return" status={d.status} label={statusLabel(d.status)} />
            <span className="tabular-nums">{d.short_code}</span>
          </span>
        }
      >
        <Card className="p-3">
          <dl className="divide-y divide-border">
            <Row label={t("detail.order")} value={d.order_no} />
            <Row label={t("detail.seller")} value={d.seller_name ?? none} />
            <Row label={t("detail.customer")} value={d.customer_name ?? none} />
            <Row label={t("detail.phone")} value={d.customer_phone_masked ?? none} />
            <Row label={t("detail.opened")} value={when(d.created_at)} />
            <Row
              label={t("detail.delivered")}
              value={d.delivered_at ? when(d.delivered_at) : none}
            />
            <Row
              label={t("detail.windowEnds")}
              value={d.window_ends_at ? when(d.window_ends_at) : none}
            />
            <Row
              label={t("detail.customerChoice")}
              value={
                d.customer_choice === "pickup" || d.customer_choice === "dropoff"
                  ? t(`choice.${d.customer_choice}`)
                  : none
              }
            />
            <Row
              label={t("detail.payment")}
              value={
                d.payment_method && t.has(`payment.${d.payment_method}` as never)
                  ? t(`payment.${d.payment_method}` as never)
                  : d.payment_method
                    ? humaniseCode(d.payment_method)
                    : none
              }
            />
          </dl>
        </Card>
      </Section>

      <Section heading={t("detail.headingActions")}>
        <ActionsPanel d={d} />
        {d.payment_method === "cod" ? <Alert variant="info">{t("cashNote")}</Alert> : null}
      </Section>

      <Section heading={t("detail.headingItems")}>
        <ul className="space-y-2">
          {d.lines.map((l) => (
            <li key={l.order_item_id}>
              <Card className="space-y-1 p-3 text-sm">
                <p className="font-medium">{l.title}</p>
                <p className="text-muted-foreground">{t("detail.qty", { count: l.qty })}</p>
                <p>{reasonText(l)}</p>
                <p className="text-muted-foreground">
                  {l.reason_kind === "fault" ? t("kind.fault") : t("kind.change_of_mind")}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section heading={t("detail.headingNote")}>
        <p className="whitespace-pre-line text-sm">{d.customer_note ?? t("detail.noNote")}</p>
        {d.status === "pickup_rejected" && d.decision_reason ? (
          <p className="text-sm">
            <span className="text-muted-foreground">{t("detail.rejectionReason")} </span>
            {d.decision_reason}
          </p>
        ) : null}
      </Section>

      <Section heading={t("detail.headingPhotos")}>
        {d.photos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("photos.none")}</p>
        ) : (
          <ul className="space-y-2">
            {d.photos.map((p, i) => (
              <Photo key={p} path={p} n={i + 1} />
            ))}
          </ul>
        )}
      </Section>

      <Section heading={t("detail.headingPickup")}>
        <PickupBlock d={d} />
      </Section>

      {d.delivery_mode === "HYPERLOCAL" ? <RiderPickupSection returnId={d.return_id} /> : null}

      <Section heading={t("detail.headingQc")}>
        <QcBlock d={d} />
      </Section>

      <Section heading={t("detail.headingRefund")}>
        <RefundBlock d={d} />
      </Section>

      {d.claim || d.can_decide_claim ? (
        <Section heading={t("claim.heading")}>
          <ClaimBlock d={d} />
          {d.can_decide_claim && !d.claim ? <ClaimPanel d={d} /> : null}
        </Section>
      ) : null}

      <Section heading={t("detail.headingHistory")}>
        {d.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>
        ) : (
          <ol className="space-y-2">
            {d.events.map((e, i) => (
              <li key={`${e.at}-${i}`} className="rounded-md border border-border p-2 text-sm">
                <p className="font-medium">
                  {statusLabel(e.status)} ·{" "}
                  {t.has(`by.${e.by}` as never) ? t(`by.${e.by}` as never) : humaniseCode(e.by)}
                </p>
                {e.reason ? <p>{e.reason}</p> : null}
                <p className="text-muted-foreground tabular-nums">{when(e.at)}</p>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

/** /returns/$returnId: one return request in a side sheet, read from the database. */
export function ReturnDetailView({ returnId, onClose }: { returnId: string; onClose: () => void }) {
  const t = useTranslations("adminReturns");
  const q = useReturnDetail(returnId);
  const showSkeleton = useDelayed(q.isPending);

  let content: ReactNode;
  if (q.isError) {
    const key = mapError(q.error);
    content =
      key === "notFound" ? (
        <NotFoundState
          title={t("detail.notFound")}
          hint={t("detail.notFoundHint")}
          headingLevel={3}
          back={
            <button
              type="button"
              className={buttonVariants({ variant: "outline" })}
              onClick={onClose}
            >
              {t("detail.backToList")}
            </button>
          }
        />
      ) : key === "forbidden" ? (
        <DeskForbidden headingLevel={3} />
      ) : (
        <DeskLoadError
          title={t("detail.errorTitle")}
          headingLevel={3}
          onRetry={() => void q.refetch()}
          retrying={q.isRefetching}
        />
      );
  } else if (q.isPending) {
    content = showSkeleton ? (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    ) : null;
  } else {
    content = <Body d={q.data} />;
  }

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="overflow-y-auto sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle className="tabular-nums">
            {q.data ? t("detail.title", { code: q.data.short_code }) : t("detail.headingSummary")}
          </SheetTitle>
          <SheetDescription>{t("detail.description")}</SheetDescription>
        </SheetHeader>
        {content}
        <SheetFooter className="sticky -bottom-6 z-10 -mx-6 -mb-6 border-t border-border bg-card px-6 py-3">
          <button
            type="button"
            className={buttonVariants({ variant: "outline" })}
            onClick={onClose}
          >
            {t("detail.backToList")}
          </button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
