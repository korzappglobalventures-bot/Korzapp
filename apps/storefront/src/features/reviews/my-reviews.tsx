"use client";

import { Button } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { formatDate } from "./core";
import { DeleteForm, EditForm, FormSlot } from "./lazy-forms";
import { Stars } from "./stars";
import type { MyReview } from "./types";

type Mode = "view" | "edit" | "delete";

function MyReviewItem({ review, locale }: { review: MyReview; locale: string }) {
  const t = useTranslations("reviews");
  const [mode, setMode] = useState<Mode>("view");
  const gone = review.status === "removed";
  const statusKey = review.authorRemoved ? "deleted" : review.status;
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-4">
      <p className="text-sm text-muted-foreground">
        {t("mine.item", { date: formatDate(review.createdAt, locale) })}
      </p>
      {!review.authorRemoved ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Stars rating={review.rating} label={t("summary.stars", { rating: review.rating })} />
          <span className="font-semibold">{review.title ?? t("item.untitled")}</span>
        </div>
      ) : null}
      {review.body && !gone ? <p className="whitespace-pre-line">{review.body}</p> : null}
      <p className="text-sm font-medium">{t(`mine.status.${statusKey}`)}</p>
      {mode === "edit" ? (
        <FormSlot height="h-96">
          <EditForm review={review} onClose={() => setMode("view")} />
        </FormSlot>
      ) : mode === "delete" ? (
        <FormSlot height="h-24">
          <DeleteForm review={review} onClose={() => setMode("view")} />
        </FormSlot>
      ) : gone ? null : (
        <>
          {!review.editable ? (
            <p className="text-sm text-muted-foreground">{t("mine.windowClosed")}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {review.editable ? (
              <Button type="button" variant="outline" onClick={() => setMode("edit")}>
                {t("mine.edit")}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setMode("delete")}>
              {t("mine.delete")}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/** The customer's own reviews of this product, one block per review (a product bought twice can have two). */
export function MyReviews({ reviews, locale }: { reviews: MyReview[]; locale: string }) {
  const t = useTranslations("reviews");
  if (reviews.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-base font-semibold">{t("mine.heading")}</h3>
      <ul className="flex flex-col gap-3">
        {reviews.map((r) => (
          <MyReviewItem key={r.id} review={r} locale={locale} />
        ))}
      </ul>
    </div>
  );
}
