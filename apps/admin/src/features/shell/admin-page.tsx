import {
  BackLink,
  buttonVariants,
  ErrorState,
  ForbiddenState,
  NotFoundState,
  PageHeader,
  cn,
} from "@korza/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

/**
 * The one admin page frame (wave 1 T6): the `main` landmark every route renders, with the same width, padding
 * and left edge on every desk. The page fills the space beside the sidebar (it is capped only at 120 rem, so an
 * ultrawide monitor does not stretch lines without end). `narrow` keeps a single form or detail readable (about 48 rem) without moving the
 * left edge: the column is capped, never centred.
 */
export function AdminMain({
  children,
  narrow = false,
  className,
}: {
  children: ReactNode;
  narrow?: boolean;
  className?: string;
}) {
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={cn(
        "w-full min-w-0 max-w-[120rem] space-y-4 p-4 outline-none md:p-6 xl:px-8",
        className,
      )}
    >
      {narrow ? <div className="max-w-3xl space-y-4">{children}</div> : children}
    </main>
  );
}

/**
 * A desk or detail page: AdminMain plus the shared PageHeader (h1, intro capped at a readable width, back link
 * above the title, actions on the right). On a detail page the title names the record, not the queue.
 */
export function AdminPage({
  title,
  description,
  back,
  meta,
  actions,
  narrow,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  back?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  narrow?: boolean;
  children?: ReactNode;
}) {
  return (
    <AdminMain narrow={narrow ?? false}>
      <PageHeader
        className="mb-2"
        title={title}
        description={description}
        back={back}
        meta={meta}
        actions={actions}
      />
      {children}
    </AdminMain>
  );
}

/** The back link above a detail page's h1: `<AdminBack to="/kyc">All applications</AdminBack>`. */
export function AdminBack({
  to,
  search,
  children,
}: {
  to: string;
  /** The list's filters and page, so going back keeps them (wave 1 T8). */
  search?: Record<string, unknown> | undefined;
  children: ReactNode;
}) {
  return (
    <BackLink asChild>
      <Link to={to as "/"} search={search as never}>
        {children}
      </Link>
    </BackLink>
  );
}

/** True when a query error is the server's refusal (every admin API maps it to the message "forbidden"). */
export function isForbidden(error: unknown): boolean {
  return error instanceof Error && error.message === "forbidden";
}

/**
 * No permission for a desk or tab (wave 1 T7): never a "Try again", always a way back to the dashboard.
 * `headingLevel` 1 when this replaces the whole page (no other h1 is on screen).
 */
export function DeskForbidden({
  title,
  hint,
  headingLevel = 2,
}: {
  title?: string | undefined;
  hint?: ReactNode;
  headingLevel?: 1 | 2 | 3;
}) {
  const t = useTranslations("common.adminStates");
  return (
    <ForbiddenState
      title={title ?? t("forbiddenTitle")}
      hint={hint ?? t("forbiddenHint")}
      headingLevel={headingLevel}
      back={
        <Link to="/" className={buttonVariants({ variant: "outline" })}>
          {t("backToDashboard")}
        </Link>
      }
    />
  );
}

/** A failed read with a retry (wave 1 T7). The title names what failed; the hint says what to do. */
export function DeskLoadError({
  title,
  hint,
  onRetry,
  retrying,
  headingLevel = 2,
}: {
  title: string;
  hint?: ReactNode;
  onRetry?: (() => void) | undefined;
  retrying?: boolean | undefined;
  headingLevel?: 1 | 2 | 3;
}) {
  const t = useTranslations("common.adminStates");
  return (
    <ErrorState
      title={title}
      hint={hint ?? t("loadFailedHint")}
      retryLabel={onRetry ? t("tryAgain") : undefined}
      onRetry={onRetry}
      retrying={retrying}
      headingLevel={headingLevel}
    />
  );
}

/** A record that does not exist: a way back to its list, never a retry. */
export function DeskNotFound({
  title,
  hint,
  backTo,
  backLabel,
  backSearch,
  headingLevel = 2,
}: {
  title: string;
  hint?: ReactNode;
  backTo: string;
  backLabel: string;
  backSearch?: Record<string, unknown> | undefined;
  headingLevel?: 1 | 2 | 3;
}) {
  return (
    <NotFoundState
      title={title}
      hint={hint}
      headingLevel={headingLevel}
      back={
        <Link
          to={backTo as "/"}
          search={backSearch as never}
          className={buttonVariants({ variant: "outline" })}
        >
          {backLabel}
        </Link>
      }
    />
  );
}

/**
 * Picks the right state for a failed query: forbidden (no retry), else a load error with a retry.
 * Use it on every desk so the two never look alike.
 */
export function DeskQueryError({
  error,
  title,
  onRetry,
  retrying,
  headingLevel = 2,
}: {
  error: unknown;
  title: string;
  onRetry?: (() => void) | undefined;
  retrying?: boolean | undefined;
  headingLevel?: 1 | 2 | 3;
}) {
  if (isForbidden(error)) return <DeskForbidden headingLevel={headingLevel} />;
  return (
    <DeskLoadError
      title={title}
      onRetry={onRetry}
      retrying={retrying}
      headingLevel={headingLevel}
    />
  );
}
