import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  Skeleton,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { mapReviewsError, type ReviewsErrorKey } from "./errors";
import { useAnswer, useReply, useSellerQuestions, useSellerReviews } from "./hooks";
import { REVIEW_STATUSES, type Question, type Review, type ReviewStatus } from "./schema";

const selectClass =
  "h-12 rounded-md border border-border bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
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
    } catch (err) {
      setError(mapReviewsError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void go(e)} noValidate className="space-y-2">
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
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
      <Button type="submit" disabled={busy}>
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
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal">
            {t(`status.${review.status}` as never)}
          </span>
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
    data?: { pages: { items: T[] }[] } | undefined;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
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
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t("errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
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
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("loading") : t("loadMore")}
        </Button>
      ) : null}
    </>
  );
}

function ReviewsTab() {
  const t = useTranslations("sellerReviews");
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const q = useSellerReviews(status === "" ? null : status);
  return (
    <div className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span className="block font-medium">{t("reviews.filter")}</span>
        <select
          className={selectClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as ReviewStatus | "")}
        >
          <option value="">{t("reviews.allStatuses")}</option>
          {REVIEW_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}` as never)}
            </option>
          ))}
        </select>
      </label>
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
      <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          checked={unanswered}
          onChange={(e) => setUnanswered(e.target.checked)}
        />
        {t("questions.unansweredOnly")}
      </label>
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
  const keys = ["reviews", "questions"] as const;
  const move = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (i + 1) % keys.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (i + keys.length - 1) % keys.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? keys.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    setTab(keys[next]!);
    document.getElementById(`reviews-tab-${keys[next]}`)?.focus();
  };
  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("tabsLabel")} className="flex gap-2">
        {keys.map((k, i) => (
          <button
            key={k}
            id={`reviews-tab-${k}`}
            type="button"
            role="tab"
            aria-selected={tab === k}
            aria-controls="reviews-panel"
            tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)}
            onKeyDown={(e) => move(e, i)}
            className={`inline-flex min-h-12 items-center rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              tab === k ? "border-primary bg-primary/10" : "border-border hover:bg-muted"
            }`}
          >
            {t(`tabs.${k}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="reviews-panel" aria-labelledby={`reviews-tab-${tab}`}>
        {tab === "reviews" ? <ReviewsTab /> : <QuestionsTab />}
      </div>
    </div>
  );
}
