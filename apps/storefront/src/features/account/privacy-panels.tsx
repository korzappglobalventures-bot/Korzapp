"use client";

import { Button, Card } from "@korza/ui";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import {
  cancelErasure,
  downloadExport,
  requestErasure,
  requestExport,
  setConsent,
} from "./actions";
import { errorKey } from "./account-forms";
import type { ActionState, ConsentItem, ErasureView, ExportsView } from "./types";

const IDLE: ActionState = { status: "idle" };

// A file request that is still waiting after this long is "taking longer than usual" (the builder is slow or not running).
const STALE_MS = 30 * 60 * 1000;
const MAX_LOOKS = 60;

const fmt = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));

const CHANNEL: Record<string, string> = {
  marketing_sms: "sms",
  marketing_email: "email",
  marketing_whatsapp: "whatsapp",
  marketing_push: "push",
};

function ConsentRow({ item }: { item: ConsentItem }) {
  const t = useTranslations("privacy");
  const [state, action, pending] = useActionState(setConsent, IDLE);
  const channel = t(`consent.channel.${CHANNEL[item.purpose]}`);
  const isPush = item.purpose === "marketing_push";
  return (
    <li className="flex flex-col gap-1 border-b border-border py-3 last:border-b-0">
      <form action={action} className="flex items-center justify-between gap-3">
        <input type="hidden" name="purpose" value={item.purpose} />
        <input type="hidden" name="granted" value={item.granted ? "false" : "true"} />
        <div className="flex flex-col">
          <span className="font-medium">{channel}</span>
          <span className="text-sm text-muted-foreground" id={`state-${item.purpose}`}>
            {item.granted ? t("consent.on") : t("consent.off")}
          </span>
        </div>
        <Button
          type="submit"
          variant="outline"
          loading={pending}
          disabled={isPush}
          aria-describedby={`state-${item.purpose}${isPush ? " push-note" : ""}`}
          // Short visible words keep every row on one layout at 360 px; the spoken name still says which channel.
          aria-label={
            pending
              ? undefined
              : item.granted
                ? t("consent.turnOff", { channel })
                : t("consent.turnOn", { channel })
          }
        >
          {pending
            ? t("consent.saving")
            : item.granted
              ? t("consent.turnOffShort")
              : t("consent.turnOnShort")}
        </Button>
      </form>
      {isPush ? (
        <p id="push-note" className="text-sm text-muted-foreground">
          {t("consent.pushUnavailable")}
        </p>
      ) : null}
      {state.status === "error" ? (
        <ActionMessage key={state.seq} variant="error">
          {t(errorKey(state.code))}
        </ActionMessage>
      ) : null}
      <p className="sr-only" role="status">
        {state.status === "ok" ? t("consent.updated") : ""}
      </p>
    </li>
  );
}

export function ConsentCard({ items }: { items: ConsentItem[] }) {
  const t = useTranslations("privacy");
  return (
    <Card className="flex flex-col gap-2 p-4">
      <h2 className="text-lg font-semibold">{t("consent.heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("consent.intro")}</p>
      <ul>
        {items.map((i) => (
          <ConsentRow key={i.purpose} item={i} />
        ))}
      </ul>
    </Card>
  );
}

function DownloadButton({
  requestId,
  date,
  locale,
}: {
  requestId: string;
  date: string;
  locale: string;
}) {
  const t = useTranslations("privacy");
  const [state, action, pending] = useActionState(downloadExport, IDLE);
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="locale" value={locale} />
      <Button
        type="submit"
        variant="outline"
        loading={pending}
        aria-label={t("export.downloadLabel", { date })}
      >
        {pending ? t("export.downloading") : t("export.download")}
      </Button>
      {state.status === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {t(errorKey(state.code))}
        </p>
      ) : null}
    </form>
  );
}

export function ExportCard({ view, locale }: { view: ExportsView; locale: string }) {
  const t = useTranslations("privacy");
  const router = useRouter();
  const [state, action, pending] = useActionState(requestExport, IDLE);
  const waiting = view.items.filter((i) => i.status === "requested" || i.status === "building");
  const active = waiting.length > 0;
  const oldestActive = waiting.reduce<string | null>(
    (a, i) => (a === null || i.requestedAt < a ? i.requestedAt : a),
    null,
  );
  // Set after mount (the server render cannot know the visitor's clock): a request still waiting after 30 minutes means the file
  // builder is slow or down, and the page must say so instead of showing "waiting" for ever.
  const [delayed, setDelayed] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);

  // While a file is being prepared, look again every few seconds so it appears here when ready. Stop after 5 minutes of looking
  // (60 looks): a stuck request should not keep a tab polling for hours; the page says so and a reload starts again.
  useEffect(() => {
    if (!active || oldestActive === null) return;
    const check = () => setDelayed(Date.now() - new Date(oldestActive).getTime() > STALE_MS);
    const first = setTimeout(check, 0);
    let looks = 0;
    const id = setInterval(() => {
      looks += 1;
      check();
      if (looks >= MAX_LOOKS) {
        clearInterval(id);
        setGaveUp(true);
        return;
      }
      router.refresh();
    }, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
      setDelayed(false);
      setGaveUp(false);
    };
  }, [active, oldestActive, router]);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{t("export.heading")}</h2>
      <p className="text-sm text-muted-foreground">
        {t("export.body", { days: view.retentionDays })}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("export.limit", { hours: view.minIntervalHours })}
      </p>
      <form action={action} className="flex flex-col gap-2">
        <input type="hidden" name="locale" value={locale} />
        <div>
          <Button type="submit" loading={pending} disabled={active}>
            {pending ? t("export.requesting") : t("export.request")}
          </Button>
        </div>
        {active ? <p className="text-sm text-muted-foreground">{t("export.activeNote")}</p> : null}
        {active && delayed ? (
          <ActionMessage variant="info">{t("export.delayed")}</ActionMessage>
        ) : null}
        {active && gaveUp ? (
          <p className="text-sm text-muted-foreground" role="status">
            {t("export.stoppedChecking")}
          </p>
        ) : null}
        {state.status === "error" ? (
          <ActionMessage key={state.seq} variant="error">
            {state.code === "rate_limited" && state.retryAt
              ? t("export.rateLimited", { time: state.retryAt })
              : t(errorKey(state.code))}
          </ActionMessage>
        ) : null}
        {state.status === "ok" ? (
          <ActionMessage key={state.seq} variant="success">
            {t("export.requested")}
          </ActionMessage>
        ) : null}
      </form>
      {view.items.length === 0 ? (
        <p className="text-sm">{t("export.none")}</p>
      ) : (
        <ul aria-label={t("export.listLabel")} className="flex flex-col gap-2">
          {view.items.map((i) => {
            const date = fmt(i.requestedAt, locale);
            return (
              <li
                key={i.requestId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{t("export.item", { date })}</span>
                  <span className="text-sm text-muted-foreground">
                    {t(`export.status.${i.status}`)}
                    {i.canDownload && i.expiresAt
                      ? ` ${t("export.until", { date: fmt(i.expiresAt, locale) })}`
                      : ""}
                  </span>
                </div>
                {i.canDownload ? (
                  <div className="flex flex-col gap-1">
                    <DownloadButton requestId={i.requestId} date={date} locale={locale} />
                    <span className="max-w-56 text-xs text-muted-foreground">
                      {t("export.linkNote")}
                    </span>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Reasons({ reasons }: { reasons: string[] }) {
  const t = useTranslations("privacy");
  const known = ["open_order", "pending_refund", "open_dispute", "staff_or_seller_account"];
  return (
    <ul className="list-disc pl-5">
      {reasons.map((r) => (
        <li key={r}>{known.includes(r) ? t(`erase.reason.${r}`) : t("errors.erasure_blocked")}</li>
      ))}
    </ul>
  );
}

export function ErasureCard({ view, locale }: { view: ErasureView; locale: string }) {
  const t = useTranslations("privacy");
  const [confirming, setConfirming] = useState(false);
  const [reqState, reqAction, reqPending] = useActionState(requestErasure, IDLE);
  const [cancelState, cancelAction, cancelPending] = useActionState(cancelErasure, IDLE);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (confirming) headingRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = confirming;
  }, [confirming]);

  const open =
    view.request && (view.request.status === "pending" || view.request.status === "processing");

  if (open && view.request) {
    const r = view.request;
    return (
      <Card className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">{t("erase.pendingHeading")}</h2>
        <p>{t("erase.pending", { date: fmt(r.dueAt, locale) })}</p>
        {r.waitingFor.length > 0 ? (
          <div role="status" className="rounded-md border border-border bg-muted/50 p-3 text-sm">
            <p className="font-medium">{t("erase.onHoldTitle")}</p>
            <Reasons reasons={r.waitingFor} />
            <p>{t("erase.onHoldHint")}</p>
          </div>
        ) : null}
        <form action={cancelAction} className="flex flex-col gap-2">
          <div>
            <Button type="submit" variant="outline" loading={cancelPending}>
              {cancelPending ? t("erase.cancelling") : t("erase.cancel")}
            </Button>
          </div>
          {cancelState.status === "error" ? (
            <ActionMessage key={cancelState.seq} variant="error">
              {t(errorKey(cancelState.code))}
            </ActionMessage>
          ) : null}
        </form>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{t("erase.heading")}</h2>
      <p className="text-sm">{t("erase.body")}</p>
      <p className="text-sm text-muted-foreground">
        {t("erase.coolingOff", { days: view.coolingOffDays })}
      </p>
      {cancelState.status === "ok" ? (
        <ActionMessage key={cancelState.seq} variant="success">
          {t("erase.cancelled")}
        </ActionMessage>
      ) : null}
      {reqState.status === "error" && reqState.code === "erasure_blocked" ? (
        <ActionMessage key={reqState.seq} variant="error">
          <p className="font-medium">{t("erase.blockedTitle")}</p>
          <Reasons reasons={reqState.reasons ?? []} />
          <p>{t("erase.blockedHint")}</p>
        </ActionMessage>
      ) : null}
      {reqState.status === "error" && reqState.code !== "erasure_blocked" ? (
        <ActionMessage key={reqState.seq} variant="error">
          {t(errorKey(reqState.code))}
        </ActionMessage>
      ) : null}
      {!confirming ? (
        <div>
          <Button
            ref={openerRef}
            type="button"
            variant="destructive"
            onClick={() => setConfirming(true)}
          >
            {t("erase.start")}
          </Button>
        </div>
      ) : (
        <form
          action={reqAction}
          className="flex flex-col gap-3 rounded-md border border-border bg-muted/50 p-3"
          aria-labelledby="erase-heading"
        >
          <h3
            id="erase-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t("erase.confirmHeading")}
          </h3>
          <p className="text-sm">{t("erase.confirmBody", { days: view.coolingOffDays })}</p>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              name="confirm"
              required
              className="mt-1 size-5 shrink-0 accent-primary"
            />
            {t("erase.confirmCheckbox")}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" loading={reqPending}>
              {reqPending ? t("erase.requesting") : t("erase.confirmYes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={reqPending}
              onClick={() => setConfirming(false)}
            >
              {t("erase.confirmKeep")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
