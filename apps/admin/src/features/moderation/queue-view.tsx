import { formatPaise } from "@korza/shared";
import { Button, Card, EmptyState, FormMessage, ImageOff, Skeleton, useDelayed } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { BulkApproveBar } from "./bulk-approve-bar";
import { env } from "../../lib/env";
import { hoursSince, useWaitingLabel } from "../kyc/waiting";
import { DeskQueryError } from "../shell/admin-page";
import { useModerationFlags, useModerationQueue } from "./hooks";
import type { QueueItem } from "./schema";

function Thumb({ item }: { item: QueueItem }) {
  const t = useTranslations("moderation");
  return (
    <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-muted-foreground">
      {item.image ? (
        <img
          src={`${env.supabaseUrl}/storage/v1/object/public/${item.image}`}
          alt=""
          className="size-full object-cover"
        />
      ) : (
        <>
          <ImageOff aria-hidden="true" className="size-5" />
          <span className="sr-only">{t("noPhotos")}</span>
        </>
      )}
    </div>
  );
}

function useRow() {
  const t = useTranslations("moderation");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const waiting = useWaitingLabel();
  return {
    price: (item: QueueItem) =>
      item.price_min_paise === null || item.price_max_paise === null
        ? t("noPrice")
        : item.price_min_paise === item.price_max_paise
          ? formatPaise(item.price_min_paise, locale)
          : t("priceRange", {
              min: formatPaise(item.price_min_paise, locale),
              max: formatPaise(item.price_max_paise, locale),
            }),
    waiting: (item: QueueItem) => waiting(hoursSince(item.submitted_at)),
  };
}

function FlaggedChip({ words }: { words: string[] }) {
  const t = useTranslations("wave3AdminCatalog");
  return (
    <span className="inline-flex rounded-md border border-warning bg-muted px-2 py-0.5 text-xs font-normal">
      {t("flags.chip", { words: words.join(", ") })}
    </span>
  );
}

function ResubmittedChip() {
  const t = useTranslations("moderation");
  return (
    <span className="inline-flex rounded-md border border-border bg-muted px-2 py-0.5 text-xs font-normal">
      {t("resubmission")}
    </span>
  );
}

function TitleLink({ item }: { item: QueueItem }) {
  return (
    <Link
      to="/moderation/$productId"
      params={{ productId: item.product_id }}
      className="inline-flex min-h-11 items-center font-medium underline-offset-2 hover:underline"
    >
      {item.title}
    </Link>
  );
}

/** The queue as the admin table with phone cards (people-catalog-16), with how long each item has waited. */
function Rows({
  items,
  flagged,
  selected,
  toggle,
}: {
  items: QueueItem[];
  flagged: Map<string, string[]> | undefined;
  selected: Set<string>;
  toggle: (id: string) => void;
}) {
  const t = useTranslations("moderation");
  const r = useRow();
  // a listing with a banned word must be opened and read: it cannot be picked for the bulk approval
  const pickBox = (i: QueueItem) =>
    flagged?.get(i.product_id) ? (
      <span className="size-5 shrink-0" aria-hidden="true" />
    ) : (
      <input
        type="checkbox"
        className="size-5 shrink-0 accent-[var(--color-primary)]"
        checked={selected.has(i.product_id)}
        onChange={() => toggle(i.product_id)}
        aria-label={t("bulk.select", { title: i.title })}
      />
    );
  return (
    <>
      <Card className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("tableLabel")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.product")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.seller")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.category")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.price")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("columns.waiting")}
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.product_id} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <div className="flex items-center gap-3">
                    {pickBox(i)}
                    <Thumb item={i} />
                    <div className="min-w-0">
                      <TitleLink item={i} />
                      {i.resubmission ? (
                        <div>
                          <ResubmittedChip />
                        </div>
                      ) : null}
                      {flagged?.get(i.product_id) ? (
                        <div>
                          <FlaggedChip words={flagged.get(i.product_id)!} />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </th>
                <td className="px-3 py-2">{i.seller.display_name}</td>
                <td className="px-3 py-2">{i.category}</td>
                <td className="px-3 py-2 tabular-nums">
                  {r.price(i)}
                  <span className="block text-muted-foreground">
                    {t("variants", { count: i.sku_count })}
                  </span>
                </td>
                <td className="px-3 py-2 tabular-nums">{r.waiting(i)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((i) => (
          <li key={i.product_id}>
            <Card className="flex items-start gap-3 p-3">
              {pickBox(i)}
              <Thumb item={i} />
              <div className="min-w-0 flex-1 space-y-1">
                <TitleLink item={i} />
                {i.resubmission ? <ResubmittedChip /> : null}
                {flagged?.get(i.product_id) ? (
                  <FlaggedChip words={flagged.get(i.product_id)!} />
                ) : null}
                <p className="text-sm text-muted-foreground">
                  {i.seller.display_name} · {i.category}
                </p>
                <p className="text-sm tabular-nums">
                  {r.price(i)} · {t("variants", { count: i.sku_count })}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("waitingFor", { time: r.waiting(i) })}
                </p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

/** /moderation: products waiting for a decision, oldest first. Error before empty; a failed "Load more" keeps the rows. */
export function QueueView() {
  const t = useTranslations("moderation");
  const q = useModerationQueue();
  const showSkeleton = useDelayed(q.isPending);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const flagged = useModerationFlags(
    (q.data?.pages ?? []).flatMap((p) => p.items.map((i) => i.product_id)),
  ).data;

  if (q.isError && !q.data) {
    return (
      <DeskQueryError
        error={q.error}
        title={t("queueErrorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isRefetching}
      />
    );
  }
  if (q.isPending) {
    return (
      <div className={showSkeleton ? "space-y-2" : "invisible space-y-2"} aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (items.length === 0) return <EmptyState title={t("empty")} hint={t("emptyHint")} />;
  const total = q.data?.pages[0]?.total ?? items.length;
  const pickable = items.filter((i) => !flagged?.get(i.product_id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => setSelected(new Set(pickable.map((i) => i.product_id)))}
          >
            {t("bulk.selectAll", { count: pickable.length })}
          </Button>
          {selected.size > 0 ? (
            <Button variant="outline" onClick={() => setSelected(new Set())}>
              {t("bulk.clear")}
            </Button>
          ) : null}
          <span className="text-sm text-muted-foreground">
            {t("bulk.selectedCount", { count: selected.size })}
          </span>
        </div>
        {items.length > pickable.length ? (
          <p className="text-sm text-muted-foreground">
            {t("bulk.flaggedNote", { count: items.length - pickable.length })}
          </p>
        ) : null}
        <BulkApproveBar
          ids={[...selected]}
          onDone={(s) =>
            setSelected((cur) => {
              const next = new Set(cur);
              for (const i of s.items) if (i.result === "approved") next.delete(i.id);
              return next;
            })
          }
        />
      </Card>
      <Rows items={items} flagged={flagged} selected={selected} toggle={toggle} />
      <div className="flex flex-col items-center gap-2">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {t("showing", { shown: items.length, total })}
        </p>
        {q.isFetchNextPageError ? (
          <FormMessage tone="error">{t("loadMoreFailed")}</FormMessage>
        ) : null}
        {q.hasNextPage ? (
          <Button
            variant="outline"
            size="lg"
            loading={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {q.isFetchingNextPage ? t("loadingMore") : t("loadMore")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
