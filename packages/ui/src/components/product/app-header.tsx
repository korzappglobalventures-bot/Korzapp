import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * The top bar of the seller and admin apps: a `<header>` landmark with the app name on the left and
 * the caller's actions (language switch, sign-out) on the right. `h-14 px-4 md:px-6` per
 * docs/DESIGN.md section 2.6; sticky, so each app sets `scroll-padding-top` to keep focus visible.
 */
export function AppHeader({
  appName,
  appLabel,
  actions,
  className,
}: {
  /** The brand, e.g. "Korza". */
  appName: ReactNode;
  /** Which app this is ("Seller", "Admin"). Hidden on the narrowest screens to make room. */
  appLabel?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header
      data-print="hide"
      className={cn(
        "sticky top-0 z-40 flex h-14 items-center justify-between gap-2 border-b border-border bg-background px-4 md:px-6",
        className,
      )}
    >
      <p className="flex items-baseline gap-2 text-lg font-semibold">
        <span>{appName}</span>
        {appLabel ? (
          <span className="hidden text-sm font-normal text-muted-foreground sm:inline">
            {appLabel}
          </span>
        ) : null}
      </p>
      {actions ? <div className="flex items-center gap-1">{actions}</div> : null}
    </header>
  );
}
