import { Alert, Button, Card, Skeleton, useDelayed } from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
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

function useWhen() {
  const locale = useLocale();
  return (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
      ? ""
      : new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
          timeZone: "Asia/Kolkata",
        }).format(d);
  };
}

function Failure({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const t = useTranslations("adminNotifications");
  const forbidden = error.message === "forbidden";
  return (
    <Alert variant="error">
      <p>{forbidden ? t("errors.forbidden") : t("errors.load")}</p>
      {forbidden ? null : (
        <Button variant="outline" onClick={onRetry}>
          {t("errors.retry")}
        </Button>
      )}
    </Alert>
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
            value={g.providers[c] ?? t("gates.noProvider")}
          />
        ))}
      </dl>
    </Card>
  );
}

function Summary({ o }: { o: Overview }) {
  const t = useTranslations("adminNotifications");
  const total = Object.values(o.jobs).reduce((a, b) => a + b, 0);
  return (
    <>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{t("queue.heading")}</h2>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={t("queue.queued")} value={o.queue.queued} />
          <Stat label={t("queue.sending")} value={o.queue.sending} />
          <Stat label={t("queue.overdue")} value={o.queue.overdue} />
          <Stat
            label={t("queue.oldest")}
            value={t("queue.seconds", { n: o.queue.oldest_wait_seconds })}
          />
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
              <thead>
                <tr>
                  <th className="py-1 pr-3">{t("template.name")}</th>
                  <th className="py-1 pr-3">{t("template.channel")}</th>
                  <th className="py-1 pr-3">{t("template.sent")}</th>
                  <th className="py-1 pr-3">{t("template.failed")}</th>
                  <th className="py-1">{t("template.suppressed")}</th>
                </tr>
              </thead>
              <tbody>
                {o.by_template.map((r) => (
                  <tr key={`${r.template}/${r.channel}`} className="border-t border-border">
                    <td className="py-1 pr-3">{r.template}</td>
                    <td className="py-1 pr-3">
                      {(CHANNELS as readonly string[]).includes(r.channel)
                        ? t(`channel.${r.channel}`)
                        : r.channel}
                    </td>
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
  const [status, setStatus] = useState<Status>("dead");
  const q = useJobs(status, null);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("list.heading")}</h2>
      <div role="group" aria-label={t("list.status")} className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <Button
            key={s}
            type="button"
            variant={s === status ? "default" : "outline"}
            aria-pressed={s === status}
            onClick={() => setStatus(s)}
          >
            {t(`list.status_${s}`)}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <Failure error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("list.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((j) => (
            <li key={j.id} className="space-y-1 py-2 text-sm">
              <p className="font-medium">
                {j.template} ·{" "}
                {(CHANNELS as readonly string[]).includes(j.channel)
                  ? t(`channel.${j.channel}`)
                  : j.channel}
                {j.fallback ? ` · ${t("list.fallback")}` : ""}
              </p>
              <p className="text-muted-foreground">
                {t("list.when")}: {when(j.created_at)} · {t("list.attempts")}: {j.attempts} ·{" "}
                {t("list.recipient")}: {j.recipient}
              </p>
              {j.reason || j.failure_code ? (
                <p className="text-muted-foreground">
                  {t("list.reason")}: {j.reason ?? j.failure_code}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {t("list.more")}
        </Button>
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
      <div role="group" aria-label={t("window.label")} className="flex flex-wrap gap-2">
        {WINDOWS.map((w) => (
          <Button
            key={w}
            type="button"
            variant={w === window ? "default" : "outline"}
            aria-pressed={w === window}
            onClick={() => setWindow(w)}
          >
            {t(`window.${w}`)}
          </Button>
        ))}
      </div>
      {q.isError ? (
        <Failure error={q.error} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        showSkeleton ? (
          <Skeleton className="h-48 w-full" />
        ) : null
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
