import { formatPaise } from "@korza/shared";
import { Button, Card, EmptyState, Skeleton, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { env } from "../../lib/env";
import { useModerationQueue } from "./hooks";
import type { QueueItem } from "./schema";

function Row({ item }: { item: QueueItem }) {
  const t = useTranslations("moderation");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const price =
    item.price_min_paise === null || item.price_max_paise === null
      ? t("noPrice")
      : item.price_min_paise === item.price_max_paise
        ? formatPaise(item.price_min_paise, locale)
        : t("priceRange", {
            min: formatPaise(item.price_min_paise, locale),
            max: formatPaise(item.price_max_paise, locale),
          });
  return (
    <Card className="flex gap-3 p-3">
      <div className="size-16 shrink-0 overflow-hidden rounded-md bg-muted">
        {item.image ? (
          <img
            src={`${env.supabaseUrl}/storage/v1/object/public/${item.image}`}
            alt=""
            className="size-full object-cover"
          />
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        <Link
          to="/moderation/$productId"
          params={{ productId: item.product_id }}
          className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline"
        >
          {item.title}
        </Link>
        {item.resubmission ? (
          <span className="ml-2 rounded-full border border-border bg-muted px-2 py-0.5 text-xs">
            {t("resubmission")}
          </span>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {item.seller.display_name} · {item.category}
        </p>
        <p className="text-sm tabular-nums">
          {price} · {t("variants", { count: item.sku_count })}
        </p>
      </div>
    </Card>
  );
}

/** /moderation: products waiting for a decision, oldest first. Error before empty. */
export function QueueView() {
  const t = useTranslations("moderation");
  const q = useModerationQueue();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const forbidden = q.error.message === "forbidden";
    return (
      <EmptyState
        role="alert"
        title={t("errorTitle")}
        {...(forbidden ? { hint: t("errorForbidden") } : { hint: t("errorHint") })}
        {...(forbidden
          ? {}
          : { action: <Button onClick={() => void q.refetch()}>{t("retry")}</Button> })}
      />
    );
  }
  if (q.isPending) {
    return showSkeleton ? (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full" />
        ))}
      </div>
    ) : null;
  }
  const items = q.data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <EmptyState title={t("empty")} />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {t("waiting", { count: q.data.pages[0]?.total ?? items.length })}
      </p>
      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.product_id}>
            <Row item={i} />
          </li>
        ))}
      </ul>
      {q.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            size="lg"
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
