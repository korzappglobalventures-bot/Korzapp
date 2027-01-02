import { Button, Card, Skeleton, buttonVariants, cn, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslations } from "use-intl";
import { countLabel, hoursSince, toTime } from "./model";
import type { Source } from "./queues";
import { useAgeText } from "./use-age-text";

/** Critical first, then the longest-waiting. A queue with no time to compare goes last. */
export function sortSources(sources: readonly Source[]): Source[] {
  return [...sources].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critical" ? -1 : 1;
    const ta = toTime(a.oldestAt) ?? Infinity;
    const tb = toTime(b.oldestAt) ?? Infinity;
    return ta - tb;
  });
}

function SeverityMark({ severity }: { severity: Source["severity"] }) {
  const t = useTranslations("adminDashboard.attention");
  // A triangle for urgent and a dot for the rest, plus words: the colour is never the only signal.
  return severity === "critical" ? (
    <span className="inline-flex items-center gap-1 text-destructive">
      <span aria-hidden="true" className="text-xs leading-none">
        ▲
      </span>
      <span className="text-xs font-semibold">{t("urgent")}</span>
    </span>
  ) : (
    <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full bg-warning" />
  );
}

function Row({ source }: { source: Source }) {
  const t = useTranslations("adminDashboard.attention");
  const age = useAgeText();
  const name = t(`names.${source.key}` as never);
  const oldest = hoursSince(source.oldestAt);
  const overdue = hoursSince(source.overdueSince);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <SeverityMark severity={source.severity} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{name}</p>
        <p className="text-sm text-muted-foreground">
          {overdue !== null
            ? t("pastDeadline", { age: age(overdue) })
            : oldest !== null
              ? t("oldest", { age: age(oldest) })
              : "\u00a0"}
        </p>
      </div>
      <span className="text-xl font-semibold tabular-nums">
        {countLabel(source.count, source.more)}
      </span>
      <Link
        to={source.to}
        aria-label={t("openNamed", { name })}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "min-h-11")}
      >
        {t("open")}
      </Link>
    </li>
  );
}

function ErrorRow({ source }: { source: Source }) {
  const t = useTranslations("adminDashboard.attention");
  const name = t(`names.${source.key}` as never);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <p role="alert" className="min-w-0 flex-1 text-sm text-muted-foreground">
        {t("loadFailed", { name })}
      </p>
      <Button variant="outline" size="sm" onClick={source.retry}>
        {t("retry")}
      </Button>
    </li>
  );
}

/**
 * "Needs attention": only the queues this person may open, the ones with something waiting first. Queues with
 * nothing waiting fold into one line, so a quiet day reads as quiet.
 */
export function AttentionCard({
  sources,
  pending,
}: {
  sources: readonly Source[];
  pending: boolean;
}) {
  const t = useTranslations("adminDashboard.attention");
  const delayed = useDelayed(pending);
  const ready = sources.filter((s) => s.state === "ready");
  const failed = sources.filter((s) => s.state === "error");
  const busy = sources.filter((s) => s.state === "loading");
  const waiting = sortSources(ready.filter((s) => s.count > 0));
  const clear = ready.filter((s) => s.count === 0);
  const actionable = waiting.length;
  // Closed at first: the header already says how many queues need action, and one click shows them.
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  return (
    <section aria-labelledby="attention-title">
      <Card className="overflow-hidden">
        <h2 id="attention-title" className="text-base font-semibold">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
          >
            <span>{t("title")}</span>
            <span className="flex items-center gap-3">
              {actionable > 0 ? (
                <span className="rounded-full bg-muted px-2.5 py-1 text-sm font-medium tabular-nums">
                  {t("queuesNeedAction", { count: actionable })}
                </span>
              ) : null}
              <span
                aria-hidden="true"
                className={cn("text-muted-foreground transition-transform", open && "rotate-180")}
              >
                ▾
              </span>
            </span>
          </button>
        </h2>
        <div id={bodyId} hidden={!open} className="border-t border-border">
          {/* The frame keeps a fixed height while the queues answer, so nothing below it jumps. */}
          {busy.length > 0 && waiting.length === 0 && failed.length === 0 ? (
            <div aria-busy="true" className={cn("space-y-2 p-4", !delayed && "invisible")}>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} aria-hidden="true" className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {waiting.map((s) => (
                <Row key={s.key} source={s} />
              ))}
              {failed.map((s) => (
                <ErrorRow key={s.key} source={s} />
              ))}
              {busy.length > 0 ? (
                <li aria-busy="true" className="px-4 py-3">
                  <Skeleton
                    aria-hidden="true"
                    className={cn("h-12 w-full", !delayed && "invisible")}
                  />
                </li>
              ) : null}
            </ul>
          )}
          {busy.length === 0 && actionable === 0 && failed.length === 0 ? (
            <div className="px-4 py-6">
              <p className="font-medium">{t("allClear")}</p>
              <p className="text-sm text-muted-foreground">{t("allClearHint")}</p>
            </div>
          ) : null}
          {clear.length > 0 && busy.length === 0 && (actionable > 0 || failed.length > 0) ? (
            <p className="border-t border-border bg-muted/30 px-4 py-2 text-sm text-muted-foreground">
              {t("clear", { names: clear.map((s) => t(`names.${s.key}` as never)).join(", ") })}
            </p>
          ) : null}
        </div>
      </Card>
    </section>
  );
}
