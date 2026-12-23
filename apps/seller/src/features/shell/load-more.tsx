import { Button, FormMessage } from "@korza/ui";
import { useTranslations } from "use-intl";

/**
 * The one "Show more" for every seller list (wave 1 T9): a full-width outline button with one wording. A failed next
 * page keeps the rows already shown and says so beside the button, which then retries.
 */
export function LoadMore({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => unknown;
}) {
  const c = useTranslations("common");
  if (!hasNextPage && !isFetchNextPageError) return null;
  return (
    <div className="space-y-2">
      <FormMessage tone="error">
        {isFetchNextPageError && !isFetchingNextPage ? c("sellerUi.loadMoreFailed") : null}
      </FormMessage>
      <Button
        variant="outline"
        size="lg"
        className="w-full"
        loading={isFetchingNextPage}
        onClick={() => void fetchNextPage()}
      >
        {isFetchNextPageError ? c("sellerUi.tryAgain") : c("sellerUi.showMore")}
      </Button>
    </div>
  );
}

/** A list query's error should replace the page only when nothing has loaded yet (TanStack sets isError on a failed next page too). */
export function failedBeforeData(q: { isError: boolean; data?: unknown }): boolean {
  return q.isError && q.data === undefined;
}
