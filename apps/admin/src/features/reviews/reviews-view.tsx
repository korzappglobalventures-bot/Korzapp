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
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { mapReviewsError, type ReviewsErrorKey } from "./errors";
import { useDismissReports, useModerate, useReviewQueue } from "./hooks";
import {
  REVIEW_KINDS,
  REVIEW_MODES,
  type QueueItem,
  type ReviewKind,
  type ReviewMode,
} from "./schema";

const REASON_MIN = 3;
const REASON_MAX = 500;

function Item({ kind, mode, item }: { kind: ReviewKind; mode: ReviewMode; item: QueueItem }) {
  const t = useTranslations("adminReviews");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const moderate = useModerate();
  const dismiss = useDismissReports();
  const [rejecting, setRejecting] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // The form appears where the button was; move focus into it so a keyboard or screen-reader user lands on the field.
  useEffect(() => {
    if (rejecting) reasonRef.current?.focus();
  }, [rejecting]);
  const [reason, setReason] = useState("");
  const [badReason, setBadReason] = useState(false);
  const [error, setError] = useState<ReviewsErrorKey | null>(null);
  const own = item.own_content === true;

  const reported = mode === "reported";
  // a live review (published tab or reported tab) can only be removed; a pending one is published or rejected
  const published = mode === "published" || reported;
  const run = async (action: "publish" | "reject" | "remove", why: string | null) => {
    setError(null);
    try {
      await moderate.mutateAsync({ kind, id: item.id, action, reason: why });
    } catch (e) {
      setError(mapReviewsError(e));
    }
  };
  const keep = async () => {
    setError(null);
    try {
      await dismiss.mutateAsync({ id: item.id, reason: null });
    } catch (e) {
      setError(mapReviewsError(e));
    }
  };
  const reject = (e: FormEvent) => {
    e.preventDefault();
    const why = reason.trim();
    if (why.length < REASON_MIN || why.length > REASON_MAX) {
      setBadReason(true);
      return;
    }
    setBadReason(false);
    void run(published ? "remove" : "reject", why);
  };

  return (
    <li>
      <Card className="space-y-2 p-4">
        <p className="text-sm text-muted-foreground">
          <Link
            to="/moderation/$productId"
            params={{ productId: item.product_id }}
            className="underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            {item.product_title}
          </Link>
          {" · "}
          {kind === "review"
            ? t("item.by", { name: item.reviewer ?? "" })
            : kind === "question"
              ? t("item.by", { name: item.asker ?? "" })
              : t(`item.answerer.${item.answerer_type ?? "customer"}` as never)}
          {" · "}
          {formatDateTime(item.created_at, locale)}
        </p>
        {kind === "review" ? (
          <p className="text-base font-medium">
            {t("item.rating", { rating: item.rating ?? 0 })}
            {item.title ? ` · ${item.title}` : ""}
          </p>
        ) : null}
        {kind === "answer" && item.question ? (
          <p className="text-sm text-muted-foreground">
            {t("item.questionWas", { question: item.question })}
          </p>
        ) : null}
        {item.body ? <p className="whitespace-pre-wrap text-sm">{item.body}</p> : null}
        {kind === "review" && (item.media_count ?? 0) > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("item.photos", { count: item.media_count ?? 0 })}
          </p>
        ) : null}
        {reported ? (
          <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
            <p className="font-medium">{t("item.reports", { count: item.report_count ?? 0 })}</p>
            <ul className="list-disc pl-5">
              {Object.entries(item.reasons ?? {}).map(([reason, count]) => (
                <li key={reason}>
                  {t(`reportReasons.${reason}` as never)}: {count}
                </li>
              ))}
            </ul>
            {(item.notes ?? []).length > 0 ? (
              <>
                <p className="font-medium">{t("item.reportNotes")}</p>
                <ul className="list-disc pl-5">
                  {(item.notes ?? []).map((n, idx) => (
                    <li key={idx} className="whitespace-pre-wrap">
                      {n}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        ) : null}
        {own ? <Alert variant="info">{t("item.own")}</Alert> : null}
        {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
        {rejecting ? (
          <form onSubmit={reject} noValidate className="space-y-2">
            <Field
              label={t("item.reasonLabel")}
              error={
                badReason
                  ? t("item.reasonInvalid", { min: REASON_MIN, max: REASON_MAX })
                  : undefined
              }
            >
              {(c) => (
                <Textarea
                  {...c}
                  ref={reasonRef}
                  value={reason}
                  maxLength={REASON_MAX}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" disabled={moderate.isPending}>
                {published ? t("item.confirmRemove") : t("item.confirmReject")}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                {t("cancel")}
              </Button>
            </div>
          </form>
        ) : published ? (
          <div className="flex flex-wrap gap-2">
            {reported ? (
              <Button disabled={own || dismiss.isPending} onClick={() => void keep()}>
                {t("item.keep")}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={own || moderate.isPending}
              onClick={() => setRejecting(true)}
            >
              {t("item.remove")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button disabled={own || moderate.isPending} onClick={() => void run("publish", null)}>
              {t("item.publish")}
            </Button>
            <Button
              variant="outline"
              disabled={own || moderate.isPending}
              onClick={() => setRejecting(true)}
            >
              {t("item.reject")}
            </Button>
          </div>
        )}
      </Card>
    </li>
  );
}

/** The pending queue of reviews, questions and answers, one tab per kind. */
export function ReviewsView() {
  const t = useTranslations("adminReviews");
  const [kind, setKind] = useState<ReviewKind>("review");
  const [mode, setMode] = useState<ReviewMode>("pending");
  // the reported tab lists reviews only
  const q = useReviewQueue(mode === "reported" ? "review" : kind, mode);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label={t("modesLabel")} className="flex flex-wrap gap-2">
        {REVIEW_MODES.map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={m === mode}
            onClick={() => setMode(m)}
            className={`inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              m === mode ? "border-primary bg-primary/10" : "border-border hover:bg-muted"
            }`}
          >
            {t(`modes.${m}` as never)}
            {m === mode && mode === "reported" && q.data ? ` (${q.data.pages[0]!.total})` : ""}
          </button>
        ))}
      </div>
      {mode === "reported" ? null : (
        <div role="tablist" aria-label={t("tabsLabel")} className="flex flex-wrap gap-2">
          {REVIEW_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === kind}
              onClick={() => setKind(k)}
              className={`inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                k === kind ? "border-primary bg-primary/10" : "border-border hover:bg-muted"
              }`}
            >
              {t(`tabs.${k}` as never)}
              {k === kind && q.data ? ` (${q.data.pages[0]!.total})` : ""}
            </button>
          ))}
        </div>
      )}
      {q.isError ? (
        <EmptyState
          role="alert"
          title={t(q.error.message === "forbidden" ? "forbidden" : "errorTitle")}
          action={<Button onClick={() => void q.refetch()}>{t("retry")}</Button>}
        />
      ) : q.isPending ? (
        showSkeleton ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null
      ) : items.length === 0 ? (
        <EmptyState
          title={t(
            mode === "published"
              ? "emptyPublished"
              : mode === "reported"
                ? "emptyReported"
                : "empty",
          )}
        />
      ) : (
        <div role="tabpanel">
          <ul className="space-y-3">
            {items.map((i) => (
              <Item
                key={`${mode}-${i.id}`}
                kind={mode === "reported" ? "review" : kind}
                mode={mode}
                item={i}
              />
            ))}
          </ul>
        </div>
      )}
      {q.hasNextPage ? (
        <Button
          variant="outline"
          className="w-full"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t("working") : t("loadMore")}
        </Button>
      ) : null}
    </div>
  );
}
