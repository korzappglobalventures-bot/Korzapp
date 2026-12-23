import { CheckCircle2, FileText, Package, RotateCcw, Skeleton, cn, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import type { ProductStatus, ProductsSearch } from "./filters";

type CardSpec = {
  key: "all" | "live" | "review" | "fix" | "draft";
  status: ProductStatus | undefined;
  titleKey: string;
  hintKey: string;
  icon: typeof Package;
  tone: string;
  count: number | null;
};

/** The four cards, from the `counts` the list read already returns (no extra call). The fourth is "Needs changes" while any product is rejected, otherwise "Drafts". */
export function summaryCards(counts: Record<string, number> | undefined): CardSpec[] {
  const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : null;
  const n = (status: string) => (counts ? (counts[status] ?? 0) : null);
  const fourth: CardSpec =
    counts && (counts.rejected ?? 0) > 0
      ? {
          key: "fix",
          status: "rejected",
          titleKey: "summaryCards.fixTitle",
          hintKey: "summaryCards.fixHint",
          icon: RotateCcw,
          tone: "bg-warning/10 text-warning",
          count: counts.rejected ?? 0,
        }
      : {
          key: "draft",
          status: "draft",
          titleKey: "summaryCards.draftTitle",
          hintKey: "summaryCards.draftHint",
          icon: FileText,
          tone: "bg-muted text-muted-foreground",
          count: n("draft"),
        };
  return [
    {
      key: "all",
      status: undefined,
      titleKey: "summaryCards.allTitle",
      hintKey: "summaryCards.allHint",
      icon: Package,
      tone: "bg-primary/10 text-primary",
      count: total,
    },
    {
      key: "live",
      status: "published",
      titleKey: "summaryCards.liveTitle",
      hintKey: "summaryCards.liveHint",
      icon: CheckCircle2,
      tone: "bg-success/10 text-success",
      count: n("published"),
    },
    {
      key: "review",
      status: "in_review",
      titleKey: "summaryCards.reviewTitle",
      hintKey: "summaryCards.reviewHint",
      icon: FileText,
      tone: "bg-info/10 text-info",
      count: n("in_review"),
    },
    fourth,
  ];
}

function SummaryCard({
  spec,
  search,
  loading,
}: {
  spec: CardSpec;
  search: ProductsSearch;
  loading: boolean;
}) {
  const t = useTranslations("products");
  const showSkeleton = useDelayed(loading);
  const selected = spec.status === search.status;
  const warn = spec.key === "fix";
  const Icon = spec.icon;
  const q = search.q ? { q: search.q } : {};
  return (
    <Link
      to="/products"
      search={spec.status ? { ...q, status: spec.status } : q}
      aria-current={selected ? "page" : undefined}
      className={cn(
        "flex min-h-24 flex-col justify-between gap-2 rounded-2xl border bg-card p-4 text-card-foreground transition-colors",
        "hover:border-primary/40 hover:bg-secondary/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary/25"
          : warn
            ? "border-warning/60"
            : "border-border",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-muted-foreground">
          {t(spec.titleKey as never)}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
            spec.tone,
          )}
        >
          <Icon className="size-4" />
        </span>
      </div>
      <div>
        {spec.count === null ? (
          loading && showSkeleton ? (
            <Skeleton className="h-8 w-14" />
          ) : (
            <p className="text-2xl font-semibold tabular-nums text-muted-foreground">—</p>
          )
        ) : (
          <p className="text-2xl font-semibold tabular-nums">{spec.count}</p>
        )}
        <p className="mt-0.5 text-xs text-muted-foreground">{t(spec.hintKey as never)}</p>
      </div>
    </Link>
  );
}

/** 4-card summary strip above the products list; each card filters the list in one tap. */
export function ProductsSummary({
  search,
  counts,
  loading,
}: {
  search: ProductsSearch;
  counts: Record<string, number> | undefined;
  loading: boolean;
}) {
  const t = useTranslations("products");
  return (
    <section aria-label={t("summaryCards.label")}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {summaryCards(counts).map((spec) => (
          <SummaryCard key={spec.key} spec={spec} search={search} loading={loading} />
        ))}
      </div>
    </section>
  );
}
