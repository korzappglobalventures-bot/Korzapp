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
  EmptyState,
  Field,
  Skeleton,
  StatusChip,
  Textarea,
  formatDateTime,
  useDelayed,
  ErrorState,
  NotFoundState,
  FilterPills,
  buttonVariants,
  choiceControlClassName,
} from "@korza/ui";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import * as api from "./api";
import { useAgentOnly } from "../auth/seller-role";
import { HandoverPanel, QcAndRefundSummary, QcPanel } from "./handover-panels";
import { RiderPickupPanel } from "./rider-pickup";
import { mapReturnsError, type ReturnsErrorKey } from "./errors";
import { useEvidenceUrl, useReturn, useReturnAction, useReturns } from "./hooks";
import { RETURN_GROUPS, type AcceptMode, type ReturnGroup } from "./schema";

const asLocale = (l: string) => (l === "hi" ? "hi" : "en");
/** Same limits as api.seller_reject_return. */
export const REJECT_MIN = 3;
export const REJECT_MAX = 300;

function useStatusLabel() {
  const t = useTranslations("sellerReturns");
  return (status: string) =>
    t.has(`status.${status}` as never) ? t(`status.${status}` as never) : t("statusUnknown");
}

/** The shop's return requests in four groups. The group counts come from the server, so a tab shows how many wait even before it is opened. */
export function ReturnsListView() {
  const t = useTranslations("sellerReturns");
  const locale = asLocale(useLocale());
  const statusLabel = useStatusLabel();
  const [group, setGroup] = useState<ReturnGroup>("needs_answer");
  const q = useReturns(group);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const counts = q.data?.pages[0]?.counts ?? {};

  return (
    <div className="space-y-4">
      <FilterPills
        label={t("groupsLabel")}
        hideLabel
        options={RETURN_GROUPS.map((g) => ({
          value: g,
          label: t(`groups.${g}` as never),
          count: typeof counts[g] === "number" ? counts[g] : undefined,
        }))}
        value={group}
        onValueChange={setGroup}
      />
      {failedBeforeData(q) ? (
        <ErrorState
          title={t("errorTitle")}
          hint={t("errorHint")}
          retryLabel={t("retry")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
      ) : !q.data ? (
        showSkeleton ? (
          <Skeleton className="h-20 w-full" aria-busy="true" />
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={t(`empty.${group}` as never)} />
      ) : (
        <ul className="space-y-3">
          {items.map((r) => (
            <li key={r.return_id}>
              <Link
                to="/returns/$returnId"
                params={{ returnId: r.return_id }}
                className="block rounded-lg outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <Card className="space-y-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-base font-medium">
                      {r.short_code}
                      {r.order_no ? ` · ${t("list.aboutOrder", { orderNo: r.order_no })}` : ""}
                    </p>
                    <StatusChip machine="return" status={r.status} label={statusLabel(r.status)} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {t("list.items", { count: r.item_count })}
                    {` · ${t(`choice.${r.customer_choice === "dropoff" ? "dropoff" : "pickup"}` as never)}`}
                    {r.has_fault ? ` · ${t("list.fault")}` : ""}
                    {` · ${formatDateTime(r.created_at, locale)}`}
                  </p>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <LoadMore
        hasNextPage={q.hasNextPage}
        isFetchingNextPage={q.isFetchingNextPage}
        isFetchNextPageError={q.isFetchNextPageError}
        fetchNextPage={() => q.fetchNextPage()}
      />
    </div>
  );
}

/** One photo from the private bucket, through a link that lasts about a minute. */
function EvidencePhoto({ path, index }: { path: string; index: number }) {
  const t = useTranslations("sellerReturns");
  const q = useEvidenceUrl(path);
  if (q.isError)
    return (
      <div className="flex size-28 flex-col items-center justify-center gap-1 rounded-md border border-border p-1 text-center text-xs">
        <span>{t("photos.failed")}</span>
        <Button variant="ghost" size="sm" onClick={() => void q.refetch()}>
          {t("photos.reload")}
        </Button>
      </div>
    );
  if (!q.data) return <Skeleton className="size-28" aria-busy="true" />;
  return (
    <a
      href={q.data}
      target="_blank"
      rel="noopener noreferrer"
      className="block rounded-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      aria-label={t("photos.open", { n: index + 1 })}
    >
      <img
        src={q.data}
        alt={t("photos.alt", { n: index + 1 })}
        className="size-28 rounded-md border border-border object-cover"
      />
    </a>
  );
}

type Pending = { kind: "accept"; mode: AcceptMode } | { kind: "reject"; reason: string };

/** Accept or reject, each behind a confirmation. Only shown while the server says `can_answer`. */
function AnswerPanel({
  returnId,
  customerChoice,
  shortCode,
}: {
  returnId: string;
  customerChoice: string;
  shortCode: string;
}) {
  const t = useTranslations("sellerReturns");
  const accept = useReturnAction(api.acceptReturn);
  const reject = useReturnAction(api.rejectReturn);
  const [mode, setMode] = useState<AcceptMode>(customerChoice === "dropoff" ? "dropoff" : "pickup");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonBad, setReasonBad] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<ReturnsErrorKey | null>(null);
  const busy = accept.isPending || reject.isPending;

  const confirm = async () => {
    if (!pending) return;
    setError(null);
    try {
      if (pending.kind === "accept") await accept.mutateAsync({ returnId, mode: pending.mode });
      else await reject.mutateAsync({ returnId, reason: pending.reason });
      setPending(null);
    } catch (err) {
      setPending(null);
      setError(mapReturnsError(err));
    }
  };

  const askReject = () => {
    const r = reason.trim();
    if (r.length < REJECT_MIN || r.length > REJECT_MAX) {
      setReasonBad(true);
      return;
    }
    setReasonBad(false);
    setPending({ kind: "reject", reason: r });
  };

  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">{t("answer.title")}</h2>
      {error ? (
        <Alert variant="error">
          {t(`errors.${error}` as never, { min: REJECT_MIN, max: REJECT_MAX } as never)}
        </Alert>
      ) : null}
      {rejecting ? (
        <div className="space-y-3">
          <Field
            label={t("answer.reasonLabel")}
            hint={t("answer.reasonHint", { min: REJECT_MIN, max: REJECT_MAX })}
            error={
              reasonBad
                ? t("answer.reasonInvalid", { min: REJECT_MIN, max: REJECT_MAX })
                : undefined
            }
          >
            {(control) => (
              <Textarea
                rows={4}
                maxLength={REJECT_MAX}
                {...control}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" disabled={busy} onClick={askReject}>
              {t("answer.reject")}
            </Button>
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setRejecting(false);
                setReasonBad(false);
              }}
            >
              {t("answer.back")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("answer.modeLabel")}</legend>
            {(["pickup", "dropoff"] as const).map((m) => (
              <div key={m} className="space-y-1">
                <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="radio"
                    name="return-mode"
                    className={choiceControlClassName}
                    aria-describedby={`return-mode-${m}-hint`}
                    checked={mode === m}
                    onChange={() => setMode(m)}
                  />
                  {t(`mode.${m}.title` as never)}
                </label>
                <p id={`return-mode-${m}-hint`} className="ps-7 text-sm text-muted-foreground">
                  {t(`mode.${m}.hint` as never)}
                </p>
              </div>
            ))}
            <p className="text-sm text-muted-foreground">
              {t("answer.customerChose", {
                choice: t(`choice.${customerChoice === "dropoff" ? "dropoff" : "pickup"}` as never),
              })}
            </p>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => setPending({ kind: "accept", mode })}>
              {t("answer.accept")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
              {t("answer.rejectStart")}
            </Button>
          </div>
        </div>
      )}
      <AlertDialog open={pending !== null} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pending?.kind === "reject"
                ? t("confirm.rejectTitle", { code: shortCode })
                : t("confirm.acceptTitle", { code: shortCode })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.kind === "reject"
                ? t("confirm.rejectBody")
                : t(`confirm.acceptBody.${pending?.mode ?? "pickup"}` as never)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pending?.kind === "reject" ? (
            <p className="whitespace-pre-wrap rounded-md bg-muted p-3 text-sm">{pending.reason}</p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant={pending?.kind === "reject" ? "destructive" : "default"}
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void confirm();
              }}
            >
              {busy
                ? t("confirm.working")
                : pending?.kind === "reject"
                  ? t("confirm.rejectYes")
                  : t("confirm.acceptYes")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** One return request: what, how many, why, the customer's photos and note, the timeline, and the answer. No price and no phone number. */
export function ReturnDetailView({ returnId }: { returnId: string }) {
  const t = useTranslations("sellerReturns");
  const locale = asLocale(useLocale());
  const statusLabel = useStatusLabel();
  const q = useReturn(returnId);
  const { agentOnly } = useAgentOnly();
  const showSkeleton = useDelayed(q.isPending);

  // The page's back link (to all returns) stays above these states: it lives in the route.
  if (q.isError)
    return q.error.message === "not_found" ? (
      <NotFoundState
        title={t("notFound")}
        back={
          <Link to="/returns" className={buttonVariants({ variant: "outline", size: "lg" })}>
            {t("detail.back")}
          </Link>
        }
      />
    ) : (
      <ErrorState
        title={t("detailErrorTitle")}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  if (q.isPending)
    return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;

  const r = q.data;
  const addr = r.pickup_address;
  const addrLines = addr
    ? [
        addr.name,
        addr.line1,
        addr.line2,
        addr.landmark,
        [addr.city, addr.pincode].filter(Boolean).join(" "),
      ].filter((x): x is string => typeof x === "string" && x.trim() !== "")
    : [];
  const by = (k: string) => (["customer", "seller", "staff", "system"].includes(k) ? k : "system");

  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{r.short_code}</h2>
          <StatusChip machine="return" status={r.status} label={statusLabel(r.status)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {r.order_no ? `${t("list.aboutOrder", { orderNo: r.order_no })} · ` : ""}
          {t("detail.requested", { date: formatDateTime(r.created_at, locale) })}
        </p>
        <p className="text-sm">
          {t("detail.customerChose", {
            choice: t(`choice.${r.customer_choice === "dropoff" ? "dropoff" : "pickup"}` as never),
          })}
        </p>
        {r.window_ends_at ? (
          <p className="text-sm text-muted-foreground">
            {t("detail.windowEnds", { date: formatDateTime(r.window_ends_at, locale) })}
          </p>
        ) : null}
        {r.decision_reason ? (
          <p className="text-sm">{t("detail.decisionReason", { reason: r.decision_reason })}</p>
        ) : null}
      </Card>

      {r.claim ? (
        <Card className="space-y-1 p-4" data-testid="return-claim">
          <h2 className="text-lg font-semibold">{t("claim.heading")}</h2>
          <p className="text-sm">
            {r.claim.decision === "refund"
              ? t(
                  r.claim.cost_bearer === "platform"
                    ? "claim.refundPlatform"
                    : "claim.refundSeller",
                )
              : t("claim.deny")}
          </p>
          {r.claim.reason ? (
            <p className="text-sm">{t("claim.reason", { reason: r.claim.reason })}</p>
          ) : null}
          {r.claim.at ? (
            <p className="text-sm text-muted-foreground">
              {t("claim.at", { date: formatDateTime(r.claim.at, locale) })}
            </p>
          ) : null}
        </Card>
      ) : null}

      <section aria-labelledby="return-items" className="space-y-2">
        <h2 id="return-items" className="text-lg font-semibold">
          {t("detail.items")}
        </h2>
        <ul className="space-y-2">
          {r.lines.map((l) => (
            <li key={l.order_item_id}>
              <Card className="space-y-1 p-3">
                <p className="text-base font-medium">
                  {l.title} · {t("detail.qty", { qty: l.qty })}
                </p>
                <p className="text-sm text-muted-foreground">
                  {l.reason?.[locale] ?? l.reason?.en ?? l.reason_code}
                  {` · ${t(`kind.${l.reason_kind === "fault" ? "fault" : "change_of_mind"}` as never)}`}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      {r.customer_note ? (
        <Card className="space-y-1 p-4">
          <h2 className="text-sm font-medium">{t("detail.note")}</h2>
          <p className="whitespace-pre-wrap text-sm">{r.customer_note}</p>
        </Card>
      ) : null}

      <section aria-labelledby="return-photos" className="space-y-2">
        <h2 id="return-photos" className="text-lg font-semibold">
          {t("photos.title")}
        </h2>
        {r.photos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("photos.none")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {r.photos.map((p, i) => (
              <li key={p}>
                <EvidencePhoto path={p} index={i} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {addrLines.length > 0 ? (
        <Card className="space-y-1 p-4">
          <h2 className="text-lg font-semibold">{t("detail.pickupAddress")}</h2>
          {addrLines.map((l) => (
            <p key={l} className="text-sm">
              {l}
            </p>
          ))}
        </Card>
      ) : r.status === "return_requested" ? (
        <p className="text-sm text-muted-foreground">{t("detail.addressAfterAccept")}</p>
      ) : null}

      <section aria-labelledby="return-timeline" className="space-y-2">
        <h2 id="return-timeline" className="text-lg font-semibold">
          {t("timeline.title")}
        </h2>
        <ol className="space-y-2">
          {r.events.map((e, i) => (
            <li key={`${e.at}-${i}`}>
              <Card className="space-y-1 p-3">
                <p className="text-sm font-medium">
                  {statusLabel(e.status)}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {t(`timeline.by.${by(e.by)}` as never)} · {formatDateTime(e.at, locale)}
                  </span>
                </p>
                {e.reason ? <p className="whitespace-pre-wrap text-sm">{e.reason}</p> : null}
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <QcAndRefundSummary r={r} />

      {r.status === "pickup_scheduled" && !agentOnly ? (
        <RiderPickupPanel returnId={r.return_id} />
      ) : null}
      {r.can_confirm_pickup && !agentOnly ? <HandoverPanel r={r} /> : null}
      {r.can_record_qc && !agentOnly ? <QcPanel r={r} /> : null}

      {r.can_answer ? (
        <AnswerPanel
          returnId={r.return_id}
          customerChoice={r.customer_choice}
          shortCode={r.short_code}
        />
      ) : null}
    </div>
  );
}
