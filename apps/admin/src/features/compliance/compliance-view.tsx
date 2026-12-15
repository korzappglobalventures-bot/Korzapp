import { Card, Skeleton, cn } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { AuditSection } from "./audit-section";
import { QueryError } from "./common";
import { ConsentSection } from "./consent-section";
import { ErasureSection } from "./erasure-section";
import { ExportsSection } from "./exports-section";
import { useOverview } from "./hooks";
import { NotSetSection } from "./not-set-section";
import type { Overview } from "./schema";

const SECTIONS = ["erasure", "exports", "consent", "audit", "open"] as const;
type Section = (typeof SECTIONS)[number];

function Tile({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="space-y-0.5 rounded-md border border-border p-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function OverviewStrip({ o }: { o: Overview }) {
  const t = useTranslations("adminCompliance");
  const breachCount = o.sla_breaches.reduce((n, b) => n + b.count, 0);
  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-base font-semibold">{t("overview.heading")}</h2>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label={t("overview.pending")} value={o.erasure.pending ?? 0} />
        <Tile label={t("overview.blocked")} value={o.erasure_pending_blocked} />
        <Tile label={t("overview.processing")} value={o.erasure.processing ?? 0} />
        <Tile
          label={t("overview.exportsOpen")}
          value={(o.exports.requested ?? 0) + (o.exports.building ?? 0)}
        />
      </dl>
      <section aria-labelledby="deadline-heading" className="space-y-1">
        <h3 id="deadline-heading" className="text-sm font-semibold">
          {t("deadlines.heading")}
        </h3>
        {breachCount === 0 ? (
          <p className="text-sm text-muted-foreground">{t("deadlines.none")}</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {o.sla_breaches.map((b) => (
              <li key={`${b.subject_type}-${b.kind}`}>
                {t("deadlines.row", {
                  subject: t(`deadlines.subject.${b.subject_type}` as never),
                  kind: t(`deadlines.kind.${b.kind}` as never),
                  count: b.count,
                })}
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/grievances"
          className="inline-flex min-h-11 items-center rounded-sm text-sm text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {t("deadlines.link")}
        </Link>
      </section>
    </Card>
  );
}

export function ComplianceView() {
  const t = useTranslations("adminCompliance");
  const [section, setSection] = useState<Section>("erasure");
  const overview = useOverview();
  return (
    <div className="space-y-4">
      {overview.isPending ? <Skeleton className="h-40 w-full" /> : null}
      {overview.error ? (
        <QueryError error={overview.error} onRetry={() => void overview.refetch()} />
      ) : null}
      {overview.data ? <OverviewStrip o={overview.data} /> : null}
      <nav aria-label={t("nav.label")}>
        <ul className="flex flex-wrap gap-2">
          {SECTIONS.map((s) => (
            <li key={s}>
              <button
                type="button"
                aria-current={section === s ? "page" : undefined}
                onClick={() => setSection(s)}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-md border px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2",
                  section === s
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-accent",
                )}
              >
                {t(`nav.${s}` as never)}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {section === "erasure" ? <ErasureSection /> : null}
      {section === "exports" ? <ExportsSection /> : null}
      {section === "consent" ? <ConsentSection /> : null}
      {section === "audit" ? <AuditSection /> : null}
      {section === "open" ? <NotSetSection overview={overview.data} /> : null}
    </div>
  );
}
