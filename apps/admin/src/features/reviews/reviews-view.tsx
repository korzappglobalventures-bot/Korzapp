import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  FilterPills,
  Skeleton,
  Tabs,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskForbidden, DeskLoadError, isForbidden } from "../shell/admin-page";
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
  const startReject = () => {
    setError(null);
    setReason("");
    setBadReason(false);
    setRejecting(true);
  };
  // A promise: the dialog stays open and busy while it runs, and stays open when it throws.
  const reject = async () => {
    const why = reason.trim();
    if (why.length < REASON_MIN || why.length > REASON_MAX) {
      setBadReason(true);
      requestAnimationFrame(() => reasonRef.current?.focus());
      throw new Error("invalid_reason");
    }
    setBadReason(false);
    setError(null);
    try {
      await moderate.mutateAsync({
        kind,
        id: item.id,
        action: published ? "remove" : "reject",
        reason: why,
      });
    } catch (e) {
      setError(mapReviewsError(e));
      throw e;
    }
  };

  return (
    <li>
      <Card className="space-y-2 p-4">
        <p className="text-sm text-muted-foreground">
          <Link
            to="/moderation/$productId"
            params={{ productId: item.product_id }}
            className="inline-flex min-h-11 items-center underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
                  {t.has(`reportReasons.${reason}` as never)
                    ? t(`reportReasons.${reason}` as never)
                    : t("reportReasons.other")}
                  : {count}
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
        {error && !rejecting ? (
          <Alert variant="error">{t(`errors.${error}` as never)}</Alert>
        ) : null}
        {published ? (
          <div className="flex flex-wrap gap-2">
            {reported ? (
              <Button
                variant="outline"
                disabled={own}
                loading={dismiss.isPending}
                onClick={() => void keep()}
              >
                {t("item.keep")}
              </Button>
            ) : null}
            <Button variant="outline" disabled={own || moderate.isPending} onClick={startReject}>
              {t("item.remove")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {/* One Publish per row in a feed: outline, so no view shows several filled primaries (wave 1 T2). */}
            <Button
              variant="outline"
              disabled={own}
              loading={moderate.isPending && !rejecting}
              onClick={() => void run("publish", null)}
            >
              {t("item.publish")}
            </Button>
            <Button variant="outline" disabled={own || moderate.isPending} onClick={startReject}>
              {t("item.reject")}
            </Button>
          </div>
        )}
        <ConfirmDialog
          open={rejecting}
          onOpenChange={(o) => {
            if (!o) {
              setRejecting(false);
              setError(null);
            }
          }}
          tone="destructive"
          title={t(`item.${published ? "removeTitle" : "rejectTitle"}.${kind}` as never)}
          description={published ? t("item.removeBody") : t("item.rejectBody")}
          confirmLabel={published ? t("item.confirmRemove") : t("item.confirmReject")}
          cancelLabel={t("cancel")}
          pending={moderate.isPending}
          error={error ? t(`errors.${error}` as never) : null}
          onConfirm={reject}
        >
          <Field
            label={t("item.reasonLabel")}
            required
            error={
              badReason ? t("item.reasonInvalid", { min: REASON_MIN, max: REASON_MAX }) : undefined
            }
          >
            {(c) => (
              <Textarea
                {...c}
                ref={reasonRef}
                value={reason}
                // The dialog exists to take this reason: focus starts here, not on Cancel (DESIGN 3.7).
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                maxLength={REASON_MAX}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
        </ConfirmDialog>
      </Card>
    </li>
  );
}

/** The moderation queue: one tab per list (waiting, published, reported), filtered by kind of content. */
export function ReviewsView() {
  const t = useTranslations("adminReviews");
  const [kind, setKind] = useState<ReviewKind>("review");
  const [mode, setMode] = useState<ReviewMode>("pending");
  // the reported tab lists reviews only
  const shownKind: ReviewKind = mode === "reported" ? "review" : kind;
  const q = useReviewQueue(shownKind, mode);
  const showSkeleton = useDelayed(q.isPending);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;

  let panel;
  if (q.isError && !q.data) {
    panel = isForbidden(q.error) ? (
      <DeskForbidden />
    ) : (
      <DeskLoadError
        title={t("errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  } else if (q.isPending) {
    panel = (
      <div className="space-y-3" aria-busy="true">
        {showSkeleton ? (
          <>
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </>
        ) : null}
      </div>
    );
  } else if (items.length === 0) {
    panel = (
      <EmptyState
        title={t(
          mode === "published" ? "emptyPublished" : mode === "reported" ? "emptyReported" : "empty",
        )}
      />
    );
  } else {
    panel = (
      <div className="space-y-4">
        <ul className="space-y-3">
          {items.map((i) => (
            <Item key={`${mode}-${i.id}`} kind={shownKind} mode={mode} item={i} />
          ))}
        </ul>
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm text-muted-foreground" role="status">
            {t("showing", { count: items.length, total })}
          </p>
          {q.hasNextPage ? (
            <Button
              variant="outline"
              loading={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              {t("loadMore")}
            </Button>
          ) : null}
          {q.isFetchNextPageError ? (
            <p role="alert" className="text-sm text-destructive">
              {t("loadMoreFailed")}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <Tabs
      label={t("modesLabel")}
      tabs={REVIEW_MODES.map((m) => ({ value: m, label: t(`modes.${m}` as never) }))}
      value={mode}
      onValueChange={setMode}
      panelClassName="space-y-4"
    >
      {mode === "reported" ? null : (
        <FilterPills
          label={t("tabsLabel")}
          options={REVIEW_KINDS.map((k) => ({ value: k, label: t(`tabs.${k}` as never) }))}
          value={kind}
          onValueChange={setKind}
        />
      )}
      {panel}
    </Tabs>
  );
}
