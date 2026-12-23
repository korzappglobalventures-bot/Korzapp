import { Button, Card, FilterPills, Skeleton, cn, humaniseCode, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { useJobs, useOverview } from "./hooks";
import { CHANNELS, STATUSES, WINDOWS, type Overview, type Status, type Window } from "./schema";

const KNOWN_REASONS = [
  "channel_off",
  "no_contact",
  "user_erased",
  "rate_limited",
  "opted_out",
  "marketing_off",
  "channel_not_chosen",
  "no_channel",
];

/** A date and time in India time, written the Indian way ("12 Dec 2026, 4:05 pm"), never the US order. */
function useWhen() {
  const locale = useLocale();
  return (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Kolkata",
        }).format(d);
  };
}

/** Words for the codes this desk shows: message names, failure and suppression reasons, providers, durations. */
function useLabels() {
  const t = useTranslations("adminNotifications");
  const pick = (prefix: string, code: string) =>
    t.has(`${prefix}.${code}` as never) ? t(`${prefix}.${code}` as never) : humaniseCode(code);
  return {
    template: (code: string) => pick("templates", code),
    channel: (code: string) => pick("channel", code),
    provider: (code: string) => pick("providers", code),
    /** A job's reason: a suppression reason or a send failure, whichever it is. */
    reason: (code: string) =>
      KNOWN_REASONS.includes(code)
        ? t(`suppressed.reason.${code}` as never)
        : pick("failure", code),
    /** "40 seconds", "6 minutes", "3 hours", "2 days": never "340 s". */
    duration: (seconds: number) => {
      const s = Math.max(0, Math.round(seconds));
      if (s < 60) return t("duration.seconds", { count: s });
      if (s < 3600) return t("duration.minutes", { count: Math.floor(s / 60) });
      if (s < 48 * 3600) return t("duration.hours", { count: Math.floor(s / 3600) });
      return t("duration.days", { count: Math.floor(s / 86400) });
    },
  };
}

function Failure({
  error,
  onRetry,
  retrying,
}: {
  error: Error;
  onRetry: () => void;
  retrying: boolean;
}) {
  const t = useTranslations("adminNotifications");
  return (
    <DeskQueryError error={error} title={t("errors.load")} onRetry={onRetry} retrying={retrying} />
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="flex flex-col">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}

function Gates({ o }: { o: Overview }) {
  const t = useTranslations("adminNotifications");
  const l = useLabels();
  const g = o.gates;
  const anyOn = CHANNELS.some((c) => g.providers[c]);
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("gates.heading")}</h2>
      <p role="status" className="font-medium">
        {anyOn ? t("gates.on") : t("gates.off")}
      </p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat
          label={t("gates.sendEnabled")}
          value={g.send_enabled ? t("gates.yes") : t("gates.no")}
        />
        <Stat
          label={t("gates.killSwitch")}
          value={g.kill_switch_on ? t("gates.on_") : t("gates.off_")}
        />
        <Stat
          label={t("gates.marketingOff")}
          value={g.marketing_off ? t("gates.on_") : t("gates.off_")}
        />
        {CHANNELS.map((c) => (
          <Stat
            key={c}
            label={t("gates.provider", { channel: t(`channel.${c}`) })}
            value={g.providers[c] ? l.provider(g.providers[c]) : t("gates.noProvider")}
          />
        ))}
      </dl>
    </Card>
  );
}

function Summary({ o }: { o: Overview }) {
  const t = useTranslations("adminNotifications");
  const l = useLabels();
  const total = Object.values(o.jobs).reduce((a, b) => a + b, 0);
  return (
    <>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{t("queue.heading")}</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={t("queue.queued")} value={o.queue.queued} />
          <Stat label={t("queue.sending")} value={o.queue.sending} />
          <Stat label={t("queue.overdue")} value={o.queue.overdue} />
          <Stat label={t("queue.oldest")} value={l.duration(o.queue.oldest_wait_seconds)} />
        </dl>
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{t("jobs.heading")}</h2>
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">{t("jobs.none")}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {(["sent", "dead", "suppressed", "queued", "sending"] as const).map((s) => (
              <Stat key={s} label={t(`jobs.${s}`)} value={o.jobs[s] ?? 0} />
            ))}
          </dl>
        )}
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{t("suppressed.heading")}</h2>
        {o.suppressed_by_reason.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("suppressed.none")}</p>
        ) : (
          <ul className="space-y-1">
            {o.suppressed_by_reason.map((r) => (
              <li key={r.reason ?? "none"} className="flex justify-between gap-3">
                <span>
                  {r.reason && KNOWN_REASONS.includes(r.reason)
                    ? t(`suppressed.reason.${r.reason}`)
                    : t("suppressed.reason.unknown")}
                </span>
                <span className="font-medium">{r.count}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{t("template.heading")}</h2>
        {o.by_template.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("template.none")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{t("template.heading")}</caption>
              <thead>
                <tr className="text-muted-foreground">
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t("template.name")}
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t("template.channel")}
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t("template.sent")}
                  </th>
                  <th scope="col" className="py-1 pr-3 font-medium">
                    {t("template.failed")}
                  </th>
                  <th scope="col" className="py-1 font-medium">
                    {t("template.suppressed")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {o.by_template.map((r) => (
                  <tr key={`${r.template}/${r.channel}`} className="border-t border-border">
                    <th scope="row" className="py-1 pr-3 font-normal">
                      {l.template(r.template)}
                    </th>
                    <td className="py-1 pr-3">{l.channel(r.channel)}</td>
                    <td className="py-1 pr-3">{r.sent}</td>
                    <td className="py-1 pr-3">{r.failed}</td>
                    <td className="py-1">{r.suppressed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function JobList() {
  const t = useTranslations("adminNotifications");
  const when = useWhen();
  const l = useLabels();
  const [status, setStatus] = useState<Status>("dead");
  const q = useJobs(status, null);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("list.heading")}</h2>
      <FilterPills
        label={t("list.status")}
        options={STATUSES.map((s) => ({ value: s, label: t(`list.status_${s}`) }))}
        value={status}
        onValueChange={setStatus}
      />
      {q.isError ? (
        <Failure error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : q.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("list.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((j) => (
            <li key={j.id} className="space-y-1 py-2 text-sm">
              <p className="font-medium">
                {l.template(j.template)} · {l.channel(j.channel)}
                {j.fallback ? ` · ${t("list.fallback")}` : ""}
              </p>
              <p className="text-muted-foreground">
                {t("list.when")}: {when(j.created_at)} · {t("list.attempts")}: {j.attempts} ·{" "}
                {t("list.recipient")}: {j.recipient}
              </p>
              {j.reason || j.failure_code ? (
                <p className="text-muted-foreground">
                  {t("list.reason")}: {l.reason((j.reason ?? j.failure_code)!)}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            loading={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {t("list.more")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

export function NotificationsView() {
  const t = useTranslations("adminNotifications");
  const [window, setWindow] = useState<Window>("24h");
  const q = useOverview(window);
  const showSkeleton = useDelayed(q.isPending);
  return (
    <div className="space-y-4">
      <FilterPills
        label={t("window.label")}
        options={WINDOWS.map((w) => ({ value: w, label: t(`window.${w}`) }))}
        value={window}
        onValueChange={setWindow}
      />
      {q.isError ? (
        <Failure error={q.error} onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : q.isPending ? (
        <Skeleton className={cn("h-[40rem] w-full", !showSkeleton && "invisible")} />
      ) : (
        <>
          <Gates o={q.data} />
          <Summary o={q.data} />
          <JobList />
        </>
      )}
    </div>
  );
}
