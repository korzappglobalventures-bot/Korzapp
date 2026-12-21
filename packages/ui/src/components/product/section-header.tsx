import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * A section title with an optional quiet action on the right (for example a "See all" link), the pattern of the
 * quick-commerce references in docs/BRAND.md section 8. `id` goes on the heading so the section can use aria-labelledby.
 * Strings arrive already translated.
 */
export function SectionHeader({
  id,
  title,
  badge,
  action,
  as: Heading = "h2",
  className,
}: {
  id?: string;
  title: ReactNode;
  /** A small label next to the title (for example "Deals"). */
  badge?: ReactNode;
  /** A link rendered by the caller (next/link in the storefront), shown at the right edge. */
  action?: ReactNode;
  as?: "h1" | "h2" | "h3";
  className?: string;
}) {
  return (
    <div className={cn("flex items-end justify-between gap-3", className)}>
      <Heading id={id} className="flex items-center gap-2 text-lg font-bold sm:text-xl">
        {title}
        {badge ? (
          <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-semibold text-secondary-foreground">
            {badge}
          </span>
        ) : null}
      </Heading>
      {action ? <div className="shrink-0 text-sm font-semibold text-primary">{action}</div> : null}
    </div>
  );
}
