import { Button, FormMessage } from "@korza/ui";
import type { ReactNode } from "react";

/**
 * The one count-and-paging footer of the operations queues (orders, returns, delivery exceptions, grievances,
 * support; wave 1 T9): the count centred ("Showing 25" or "Showing 25 of 40"), then a centred outline "Show
 * more" for keyset lists. A failed "Show more" keeps the loaded rows and says so here. Orders keeps its offset
 * pager (it passes `pager` instead of `onMore`) but shows the same count words in the same place.
 */
export function QueueFooter({
  status,
  hasMore = false,
  loading = false,
  failed = false,
  onMore,
  moreLabel,
  loadingLabel,
  failedLabel,
  pager,
}: {
  /** "Showing N" or "Showing N of T", already translated. */
  status?: string | undefined;
  hasMore?: boolean | undefined;
  loading?: boolean | undefined;
  /** The last "Show more" failed: the rows already shown stay. */
  failed?: boolean | undefined;
  onMore?: (() => void) | undefined;
  moreLabel?: string | undefined;
  loadingLabel?: string | undefined;
  failedLabel?: string | undefined;
  /** Previous / Next links for an offset-paged list (orders). */
  pager?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 pt-2">
      {status ? (
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {status}
        </p>
      ) : null}
      {failed && failedLabel ? <FormMessage tone="error">{failedLabel}</FormMessage> : null}
      {hasMore && onMore ? (
        <Button variant="outline" loading={loading} onClick={onMore}>
          {loading && loadingLabel ? loadingLabel : moreLabel}
        </Button>
      ) : null}
      {pager ? <div className="w-full">{pager}</div> : null}
    </div>
  );
}
