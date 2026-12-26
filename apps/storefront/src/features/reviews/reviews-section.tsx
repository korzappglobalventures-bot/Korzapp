import { getMessages, type Locale } from "@korza/i18n";
import { cn } from "@korza/ui";
import { IntlProvider } from "../../i18n/intl-provider";
import { localePath } from "../catalog/paths";
import { getEligibility, getMyHelpfulVotes, getMyReviews, getQuestions, isSignedIn } from "./api";
import { barPercent, formatAverage } from "./core";
import { MyReviews } from "./my-reviews";
import { Questions } from "./questions";
import { ReviewList } from "./review-list";
import { reviewsT } from "./reviews-t";
import { Stars } from "./stars";
import type { QuestionsPage, ReviewsPage } from "./types";
import { WriteReview } from "./write-review";

// Only the helpful-button texts of the wave 3 namespace go to the browser, not the whole namespace.
function sectionMessages(locale: Locale) {
  const m = getMessages(locale, ["reviews", "wave3Storefront"]);
  return { reviews: m.reviews, wave3Storefront: { helpful: m.wave3Storefront.helpful } };
}

/**
 * Reviews, write-a-review and Q&A for the product page. A failed read of either part shows a short notice in its own
 * place and never breaks the rest of the product page.
 */
export async function ReviewsSection({
  productId,
  slug,
  locale,
  reviews,
}: {
  productId: string;
  slug: string;
  locale: Locale;
  /** The first page of reviews, already read by the page (it also feeds the product's structured data); null when it failed. */
  reviews: ReviewsPage | null;
}) {
  const t = reviewsT(locale);
  const here = `/p/${encodeURIComponent(slug)}`;
  const loginHref = `${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, here))}`;

  // The customer's own reviews of this product (a product bought twice can have two; nothing for a signed-out visitor) need
  // only the sign-in answer, so they chain off it and run alongside the other reads instead of after all of them.
  const signedInRead = isSignedIn();
  const [eligibility, signedIn, questions, mine, voted] = await Promise.all([
    getEligibility(productId),
    signedInRead,
    getQuestions(productId, null).catch((): QuestionsPage | null => null),
    signedInRead.then((yes) => (yes ? getMyReviews(productId) : [])),
    signedInRead.then((yes) =>
      yes && reviews ? getMyHelpfulVotes(reviews.items.map((r) => r.id)) : [],
    ),
  ]);

  // No reviews yet: one column, with the "Write a review" card as wide as the "Ask a question" card below it (two empty
  // blocks of different widths read as a broken layout).
  const noReviews = reviews !== null && reviews.summary.count === 0 && mine.length === 0;

  return (
    <IntlProvider locale={locale} messages={sectionMessages(locale)}>
      <section
        aria-labelledby="reviews-heading"
        className="flex flex-col gap-6 border-t border-border pt-8"
      >
        <h2 id="reviews-heading" className="text-xl font-semibold">
          {t("heading")}
        </h2>

        {/* Phone: summary, then the reviews, then "Write a review" (an open form must not push the reviews a screen down).
            From 1024 px: summary and the form in the left column, the reviews on the right, by grid placement only. */}
        <div
          className={cn(
            "grid gap-6",
            !noReviews && "lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start",
          )}
        >
          <div className={cn("flex flex-col gap-4", !noReviews && "lg:col-start-1 lg:row-start-1")}>
            {reviews === null ? (
              <p role="status">{t("list.unavailable")}</p>
            ) : reviews.summary.count === 0 ? (
              <p className="text-muted-foreground">{t("summary.none")}</p>
            ) : (
              <div className="flex flex-col gap-4 rounded-2xl bg-secondary p-5">
                <div className="flex flex-col gap-1">
                  <p className="text-4xl font-bold tabular-nums">
                    {t("summary.average", { average: formatAverage(reviews.summary.average ?? 0) })}
                  </p>
                  <Stars
                    rating={reviews.summary.average ?? 0}
                    label={t("summary.stars", {
                      rating: formatAverage(reviews.summary.average ?? 0),
                    })}
                  />
                  <p className="text-sm text-muted-foreground">
                    {t("summary.count", { count: reviews.summary.count })}
                  </p>
                </div>
                <div>
                  <h3 className="sr-only">{t("summary.histogramHeading")}</h3>
                  <ul className="flex flex-col gap-1.5">
                    {[5, 4, 3, 2, 1].map((stars) => {
                      const count = reviews.summary.histogram[stars - 1] ?? 0;
                      return (
                        <li key={stars} className="flex items-center gap-3 text-sm">
                          <span className="w-10 shrink-0">
                            <span className="sr-only">
                              {t("summary.histogramRow", { stars, count })}
                            </span>
                            <span aria-hidden="true">{stars}★</span>
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-2 flex-1 overflow-hidden rounded-full bg-background"
                          >
                            <span
                              className="block h-full rounded-full bg-rating"
                              style={{ width: `${barPercent(count, reviews.summary.histogram)}%` }}
                            />
                          </span>
                          <span aria-hidden="true" className="w-8 text-right tabular-nums">
                            {count}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-3 text-xs text-muted-foreground">{t("summary.honest")}</p>
                </div>
              </div>
            )}
          </div>

          <div
            className={cn(
              "flex min-w-0 flex-col gap-4",
              noReviews ? "empty:hidden" : "lg:col-start-2 lg:row-span-2 lg:row-start-1",
            )}
          >
            {reviews === null ? null : (
              <ReviewList
                productId={productId}
                locale={locale}
                initialItems={reviews.items}
                initialNext={reviews.next}
                ownReviewIds={mine.map((m) => m.id)}
                votedIds={voted}
                signedIn={signedIn}
                loginHref={loginHref}
              />
            )}
            <MyReviews reviews={mine} locale={locale} />
          </div>

          <div
            className={cn(
              "flex flex-col gap-3 rounded-2xl border border-border p-4",
              noReviews ? "lg:max-w-xl" : "lg:col-start-1 lg:row-start-2",
            )}
          >
            <h3 className="text-base font-semibold">{t("write.heading")}</h3>
            <WriteReview locale={locale} eligibility={eligibility} loginHref={loginHref} />
          </div>
        </div>
      </section>

      <section
        aria-labelledby="qa-heading"
        className="flex flex-col gap-4 border-t border-border pt-8"
      >
        <h2 id="qa-heading" className="text-xl font-semibold">
          {t("qa.heading")}
        </h2>
        {questions === null ? (
          <p role="status">{t("qa.unavailable")}</p>
        ) : (
          <Questions
            productId={productId}
            locale={locale}
            signedIn={signedIn}
            loginHref={loginHref}
            initialItems={questions.items}
            initialNext={questions.next}
          />
        )}
      </section>
    </IntlProvider>
  );
}
