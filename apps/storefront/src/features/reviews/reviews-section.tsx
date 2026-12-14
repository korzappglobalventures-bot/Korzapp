import { getMessages, type Locale } from "@korza/i18n";
import { IntlProvider } from "../../i18n/intl-provider";
import { localePath } from "../catalog/paths";
import { getEligibility, getMyReviews, getQuestions, isSignedIn } from "./api";
import { barPercent, formatAverage } from "./core";
import { MyReviews } from "./my-reviews";
import { Questions } from "./questions";
import { ReviewList } from "./review-list";
import { reviewsT } from "./reviews-t";
import { Stars } from "./stars";
import type { QuestionsPage, ReviewsPage } from "./types";
import { WriteReview } from "./write-review";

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

  const [eligibility, signedIn, questions] = await Promise.all([
    getEligibility(productId),
    isSignedIn(),
    getQuestions(productId, null).catch((): QuestionsPage | null => null),
  ]);
  // the customer's own reviews of this product (a product bought twice can have two); nothing for a signed-out visitor
  const mine = signedIn ? await getMyReviews(productId) : [];

  return (
    <IntlProvider locale={locale} messages={getMessages(locale, ["reviews"])}>
      <section
        aria-labelledby="reviews-heading"
        className="flex flex-col gap-6 border-t border-border pt-8"
      >
        <h2 id="reviews-heading" className="text-xl font-semibold">
          {t("heading")}
        </h2>

        {reviews === null ? (
          <p role="status">{t("list.unavailable")}</p>
        ) : (
          <>
            {reviews.summary.count === 0 ? (
              <p className="text-muted-foreground">{t("summary.none")}</p>
            ) : (
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-10">
                <div className="flex flex-col gap-1">
                  <p className="text-3xl font-bold">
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
                <div className="flex-1">
                  <h3 className="sr-only">{t("summary.histogramHeading")}</h3>
                  <ul className="flex flex-col gap-1">
                    {[5, 4, 3, 2, 1].map((stars) => {
                      const count = reviews.summary.histogram[stars - 1] ?? 0;
                      return (
                        <li key={stars} className="flex items-center gap-3 text-sm">
                          <span className="w-16 shrink-0">
                            <span className="sr-only">
                              {t("summary.histogramRow", { stars, count })}
                            </span>
                            <span aria-hidden="true">{stars}★</span>
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
                          >
                            <span
                              className="block h-full rounded-full bg-warning"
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
                  <p className="mt-2 text-sm text-muted-foreground">{t("summary.honest")}</p>
                </div>
              </div>
            )}
            <ReviewList
              productId={productId}
              locale={locale}
              initialItems={reviews.items}
              initialNext={reviews.next}
              ownReviewIds={mine.map((m) => m.id)}
              signedIn={signedIn}
              loginHref={loginHref}
            />
          </>
        )}

        <MyReviews reviews={mine} locale={locale} />

        <div className="flex flex-col gap-3">
          <h3 className="text-base font-semibold">{t("write.heading")}</h3>
          <WriteReview locale={locale} eligibility={eligibility} loginHref={loginHref} />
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
