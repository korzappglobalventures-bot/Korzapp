import { Card, ErrorState, Skeleton, useDelayed } from "@korza/ui";
import { useTranslations } from "use-intl";

/**
 * A delivery panel whose read failed (wave 1 T7): a card that says so with Try again, never a panel that silently
 * disappears. "not_found" is not a failure here (no booking or nothing to show yet); the caller renders nothing then.
 */
export function PanelError({
  title,
  onRetry,
  retrying,
}: {
  title: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  const t = useTranslations("fulfilment");
  return (
    <Card className="p-0">
      <ErrorState
        headingLevel={2}
        className="py-6"
        title={title}
        hint={t("errorHint")}
        retryLabel={t("retry")}
        onRetry={onRetry}
        retrying={retrying}
      />
    </Card>
  );
}

/** While a panel's read runs: a card-shaped placeholder after the usual short delay (no flash on a fast read). */
export function PanelLoading() {
  const show = useDelayed(true);
  return show ? <Skeleton aria-busy="true" className="h-32 w-full rounded-xl" /> : null;
}
