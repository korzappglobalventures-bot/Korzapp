"use client";

import { Button } from "@korza/ui";
import { useTranslations } from "next-intl";
import { lazy, Suspense, useState, useTransition } from "react";
import { loadMoreReviews } from "./actions";
import { formatDate } from "./core";
import { ReportReview } from "./report-review";
import { Stars } from "./stars";
import type { Cursor, ReviewItem } from "./types";

// The helpful toggle is its own chunk, so it is not part of the product page's first load (docs/05 8.2).
const HelpfulButton = lazy(() =>
  import("./helpful-button").then((m) => ({ default: m.HelpfulButton })),
);

/** Published reviews, newest first, with the seller's reply inline and a "Show more" button for the next page. */
export function ReviewList({
  productId,
  locale,
  initialItems,
  initialNext,
  ownReviewIds,
  votedIds,
  signedIn,
  loginHref,
}: {
  productId: string;
  locale: string;
  /** The signed-in customer's own review ids of this product: a review cannot be reported by its own author. */
  ownReviewIds: readonly string[];
  /** Review ids on this page the signed-in customer already marked helpful. */
  votedIds: readonly string[];
  signedIn: boolean;
  loginHref: string;
  initialItems: ReviewItem[];
  initialNext: Cursor | null;
}) {
  const t = useTranslations("reviews");
  const [items, setItems] = useState(initialItems);
  const [next, setNext] = useState(initialNext);
  const [failed, setFailed] = useState(false);
  const [voted, setVoted] = useState<readonly string[]>(votedIds);
  const [pending, startTransition] = useTransition();

  function more() {
    if (!next) return;
    setFailed(false);
    startTransition(async () => {
      const res = await loadMoreReviews(productId, next);
      if (res.status !== "ok") {
        setFailed(true);
        return;
      }
      // a review that arrived on both pages (a new one shifted the cursor) is shown once
      setItems((cur) => [...cur, ...res.items.filter((r) => !cur.some((c) => c.id === r.id))]);
      setNext(res.next);
      setVoted((cur) => [...new Set([...cur, ...res.voted])]);
    });
  }

  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-4" aria-label={t("heading")}>
        {items.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 rounded-2xl border border-border p-4">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <Stars rating={r.rating} label={t("summary.stars", { rating: r.rating })} />
              <span className="font-semibold">{r.title ?? t("item.untitled")}</span>
            </div>
            {r.body ? (
              <p className="whitespace-pre-line leading-relaxed [overflow-wrap:anywhere]">
                {r.body}
              </p>
            ) : null}
            <p className="text-sm text-muted-foreground">
              {r.verifiedPurchase ? `${t("item.verified")} · ` : ""}
              {t("item.by", { name: r.reviewer ?? t("item.anonymous") })} ·{" "}
              {formatDate(r.createdAt, locale)}
            </p>
            {r.sellerReply ? (
              <div className="rounded-xl border-l-4 border-primary bg-secondary p-3 text-sm">
                <p className="font-semibold">{t("item.sellerReply")}</p>
                <p className="whitespace-pre-line">{r.sellerReply}</p>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-4">
              <Suspense fallback={<span className="inline-block min-h-11" />}>
                <HelpfulButton
                  reviewId={r.id}
                  count={r.helpfulCount}
                  voted={voted.includes(r.id)}
                  own={ownReviewIds.includes(r.id)}
                  signedIn={signedIn}
                  loginHref={loginHref}
                />
              </Suspense>
              {ownReviewIds.includes(r.id) ? null : (
                <ReportReview reviewId={r.id} signedIn={signedIn} loginHref={loginHref} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("list.loadError")}
        </p>
      ) : null}
      {next ? (
        <div>
          <Button type="button" variant="outline" loading={pending} onClick={more}>
            {t("list.more")}
          </Button>
          <p className="sr-only" role="status">
            {pending ? t("list.loading") : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}
