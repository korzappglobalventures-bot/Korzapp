import {
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorState,
  Field,
  FormMessage,
  Select,
  Skeleton,
  StatusChip,
  Tabs,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { failedBeforeData, LoadMore } from "../shell/load-more";
import { useSellerToast } from "../shell/seller-page";
import { useLocale, useTranslations } from "use-intl";
import { mapReviewsError, type ReviewsErrorKey } from "./errors";
import { useAnswer, useReply, useSellerQuestions, useSellerReviews } from "./hooks";
import { REVIEW_STATUSES, type Question, type Review, type ReviewStatus } from "./schema";

const MIN = 2;
const MAX = 2000;

/** A small text form: one box, one send button, the mapped error under it. */
function TextForm({
  label,
  submit,
  onSend,
}: {
  label: string;
  submit: string;
  onSend: (text: string) => Promise<void>;
}) {
  const t = useTranslations("sellerReviews");
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  const [error, setError] = useState<ReviewsErrorKey | null>(null);
  const [busy, setBusy] = useState(false);
  const { toast } = useSellerToast();
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const v = text.trim();
    if (v.length < MIN || v.length > MAX) {
      setBad(true);
      return;
    }
    setBad(false);
    setBusy(true);
    try {
      await onSend(v);
      setText("");
      toast({ message: t("sent"), tone: "success" });
    } catch (err) {
      setError(mapReviewsError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void go(e)} noValidate className="space-y-2">
      <Field label={label} error={bad ? t("invalidText", { min: MIN, max: MAX }) : undefined}>
        {(control) => (
          <Textarea
            {...control}
            value={text}
            maxLength={MAX}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      <FormMessage tone="error">{error ? t(`errors.${error}` as never) : null}</FormMessage>
      {/* Outline: a list can hold many of these forms, and none is the page's one main action. */}
      <Button type="submit" variant="outline" disabled={busy}>
        {busy ? t("working") : submit}
      </Button>
    </form>
  );
}

function ProductLink({ id, title }: { id: string; title: string }) {
  return (
    <Link
      to="/products/$productId"
      params={{ productId: id }}
      className="inline-flex min-h-12 items-center underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {title}
    </Link>
  );
}

function ReviewCard({ review }: { review: Review }) {
  const t = useTranslations("sellerReviews");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const reply = useReply();
  return (
    <li>
      <Card className="space-y-2 p-4">
        <p className="text-sm text-muted-foreground">
          <ProductLink id={review.product_id} title={review.product_title} />
          {review.reviewer ? ` · ${t("reviews.by", { name: review.reviewer })}` : ""}
          {` · ${formatDateTime(review.created_at, locale)}`}
        </p>
        <p className="flex flex-wrap items-center gap-2 text-base font-medium">
          {t("reviews.rating", { rating: review.rating })}
          {review.title ? ` · ${review.title}` : ""}
          <StatusChip
            machine="review"
            status={review.status}
            label={t(`status.${review.status}` as never)}
            fallbackLabel={t("statusUnknown")}
          />
        </p>
        {review.body ? <p className="whitespace-pre-wrap text-sm">{review.body}</p> : null}
        {review.seller_reply ? (
          <div className="rounded-md bg-muted p-3 text-sm">
            <p className="font-medium">{t("reviews.yourReply")}</p>
            <p className="whitespace-pre-wrap">{review.seller_reply}</p>
          </div>
        ) : review.status === "published" ? (
          <TextForm
            label={t("reviews.replyLabel")}
            submit={t("reviews.send")}
            onSend={(text) => reply.mutateAsync({ reviewId: review.id, reply: text })}
          />
        ) : (
          <p className="text-xs text-muted-foreground">{t("reviews.replyWhenPublished")}</p>
        )}
      </Card>
    </li>
  );
}

function QuestionCard({ question }: { question: Question }) {
  const t = useTranslations("sellerReviews");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const answer = useAnswer();
  return (
    <li>
      <Card className="space-y-2 p-4">
        <p className="text-sm text-muted-foreground">
          <ProductLink id={question.product_id} title={question.product_title} />
          {` · ${formatDateTime(question.created_at, locale)}`}
        </p>
        <p className="text-base font-medium">{question.body}</p>
        <p className="text-xs text-muted-foreground">
          {question.answers === 0
            ? t("questions.noAnswers")
            : t("questions.answers", { count: question.answers })}
        </p>
        {question.answer_items.length > 0 ? (
          <ul className="space-y-2" aria-label={t("questions.answersHeading")}>
            {question.answer_items.map((a) => (
              <li key={a.id} className="rounded-md bg-muted/50 p-2 text-sm">
                <p className="whitespace-pre-wrap">{a.body}</p>
                <p className="text-xs text-muted-foreground">
                  {a.answered_by_name
                    ? t("questions.answerBy", {
                        name: a.answered_by_name,
                        type: t(`questions.type.${a.answerer_type}`),
                      })
                    : t(`questions.type.${a.answerer_type}`)}
                  {` · ${formatDateTime(a.answered_at, locale)}`}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        <TextForm
          label={t("questions.answerLabel")}
          submit={t("questions.send")}
          onSend={(body) => answer.mutateAsync({ questionId: question.id, body })}
        />
      </Card>
    </li>
  );
}

function List<T extends { id: string }>({
  q,
  empty,
  render,
}: {
  q: {
    isError: boolean;
    isPending: boolean;
    isFetching: boolean;
    data?: { pages: { items: T[] }[] } | undefined;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    isFetchNextPageError: boolean;
    fetchNextPage: () => unknown;
    refetch: () => unknown;
  };
  empty: string;
  render: (item: T) => React.ReactNode;
}) {
  const t = useTranslations("sellerReviews");
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      {failedBeforeData(q) ? (
        <ErrorState
          headingLevel={2}
          title={t("errorTitle")}
          hint={t("errorHint")}
          retryLabel={t("retry")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
      ) : !q.data ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <ul className="space-y-3">{items.map((i) => render(i))}</ul>
      )}
      <LoadMore
        hasNextPage={q.hasNextPage}
        isFetchingNextPage={q.isFetchingNextPage}
        isFetchNextPageError={q.isFetchNextPageError}
        fetchNextPage={() => q.fetchNextPage()}
      />
    </>
  );
}

function ReviewsTab() {
  const t = useTranslations("sellerReviews");
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const q = useSellerReviews(status === "" ? null : status);
  return (
    <div className="space-y-4">
      <Field label={t("reviews.filter")}>
        {(control) => (
          <Select
            size="lg"
            wrapperClassName="sm:max-w-xs"
            {...control}
            value={status}
            onChange={(e) => setStatus(e.target.value as ReviewStatus | "")}
          >
            <option value="">{t("reviews.allStatuses")}</option>
            {REVIEW_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as never)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <List q={q} empty={t("reviews.empty")} render={(r) => <ReviewCard key={r.id} review={r} />} />
    </div>
  );
}

function QuestionsTab() {
  const t = useTranslations("sellerReviews");
  const [unanswered, setUnanswered] = useState(false);
  const q = useSellerQuestions(unanswered);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("questions.moderationNote")}</p>
      <Checkbox
        label={t("questions.unansweredOnly")}
        checked={unanswered}
        onChange={(e) => setUnanswered(e.target.checked)}
      />
      <List
        q={q}
        empty={t("questions.empty")}
        render={(x) => <QuestionCard key={x.id} question={x} />}
      />
    </div>
  );
}

/** The seller's reviews with a reply box, and the questions on their products with an answer box. */
export function ReviewsView() {
  const t = useTranslations("sellerReviews");
  const [tab, setTab] = useState<"reviews" | "questions">("reviews");
  return (
    <Tabs
      label={t("tabsLabel")}
      tabs={(["reviews", "questions"] as const).map((k) => ({ value: k, label: t(`tabs.${k}`) }))}
      value={tab}
      onValueChange={setTab}
    >
      {tab === "reviews" ? <ReviewsTab /> : <QuestionsTab />}
    </Tabs>
  );
}
