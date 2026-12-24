import { AlertTriangle, Lock, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui/button";
import { EmptyState } from "./empty-state";

interface StateBase {
  /** Says what happened, in the app's words: "Could not load your orders". Never "Something went wrong" alone. */
  title: string;
  /** What to do next: "Check your connection and try again." */
  hint?: ReactNode;
  /** 1 when this state is the whole screen (one h1 per screen, DESIGN 6.4); 2 inside a section. */
  headingLevel?: 1 | 2 | 3 | undefined;
  icon?: ReactNode;
  className?: string;
}

/**
 * A failed READ (docs/DESIGN.md 3.3, wave 1 T7): announced (role="alert"), with an outline "Try again" only when
 * a retry can help. Failed writes use FormMessage next to the button instead. Check the query error BEFORE
 * showing an empty state.
 *
 * @example <ErrorState title={t("ordersLoadFailed")} hint={t("checkConnection")} retryLabel={t("tryAgain")} onRetry={() => q.refetch()} />
 */
export function ErrorState({
  retryLabel,
  onRetry,
  retrying = false,
  icon,
  ...rest
}: StateBase & {
  /** Words on the retry button; the button shows only when both this and onRetry are given. */
  retryLabel?: string | undefined;
  onRetry?: (() => void) | undefined;
  retrying?: boolean | undefined;
}) {
  return (
    <EmptyState
      role="alert"
      icon={icon ?? <AlertTriangle />}
      action={
        retryLabel && onRetry ? (
          <Button variant="outline" loading={retrying} onClick={onRetry}>
            {retryLabel}
          </Button>
        ) : undefined
      }
      {...rest}
    />
  );
}

/**
 * No permission (wave 1 T7): never a "Try again" (trying again cannot help), always a way back.
 *
 * @example <ForbiddenState title={t("noAccess")} hint={t("askAdmin")} back={<BackLink asChild><Link to="/">{t("home")}</Link></BackLink>} />
 */
export function ForbiddenState({
  back,
  icon,
  ...rest
}: StateBase & {
  /** A link or button that leaves this screen (rendered by the app's router). Required. */
  back: ReactNode;
}) {
  return <EmptyState role="status" icon={icon ?? <Lock />} action={back} {...rest} />;
}

/**
 * A record or page that does not exist or is hidden (wave 1 T7): a way back plus optional next steps (search,
 * browse), never "Try again".
 *
 * @example <NotFoundState title={t("ticketNotFound")} back={<Link to="/support">{t("allTickets")}</Link>} />
 */
export function NotFoundState({
  back,
  links,
  icon,
  ...rest
}: StateBase & {
  back: ReactNode;
  /** Extra ways forward, e.g. a search box or "Browse categories". */
  links?: ReactNode;
}) {
  return (
    <EmptyState
      role="status"
      icon={icon ?? <SearchX />}
      action={back}
      secondaryAction={links}
      {...rest}
    />
  );
}
