import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * The one empty / error / no-access look (docs/DESIGN.md 3.3). Errors pass role="alert" so they are announced;
 * empty results use the default "status". `secondaryAction` is the quieter second step, e.g. "Clear filters" next
 * to "Browse all". `headingLevel` makes the title a real heading (use 1 when this is the whole screen, DESIGN 6.4).
 */
export function EmptyState({
  title,
  hint,
  action,
  secondaryAction,
  icon,
  role = "status",
  headingLevel,
  className,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  /** A second, quieter action shown beside `action` (wraps below it on a phone). */
  secondaryAction?: ReactNode;
  /** A decorative icon shown in a soft circle above the title. */
  icon?: ReactNode;
  role?: "status" | "alert";
  /** Render the title as h1/h2/h3 instead of a paragraph. */
  headingLevel?: 1 | 2 | 3 | undefined;
  className?: string;
}) {
  const Title = headingLevel ? (`h${headingLevel}` as const) : "p";
  return (
    <div
      role={role}
      className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}
    >
      {icon ? (
        <span
          aria-hidden="true"
          className="mb-1 flex size-14 items-center justify-center rounded-full bg-secondary text-primary [&_svg]:size-7"
        >
          {icon}
        </span>
      ) : null}
      <Title className="text-lg font-semibold">{title}</Title>
      {hint ? <p className="max-w-prose text-base text-muted-foreground">{hint}</p> : null}
      {action || secondaryAction ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
