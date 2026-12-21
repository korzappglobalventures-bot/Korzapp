import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { X } from "../ui/icons";

const chipBase =
  "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/**
 * A pill-shaped link: sub-categories, "did you mean" suggestions. `current` marks the page the visitor is on
 * (aria-current) with the brand tint. Plain `<a>`: works without JavaScript and in any app.
 */
export function ChipLink({
  href,
  children,
  current = false,
  className,
}: {
  href: string;
  children: ReactNode;
  current?: boolean;
  className?: string;
}) {
  return (
    <a
      href={href}
      aria-current={current ? "page" : undefined}
      className={cn(
        chipBase,
        current
          ? "border-primary bg-primary/10 text-primary"
          : "border-border bg-background hover:border-primary/40 hover:bg-secondary",
        className,
      )}
    >
      {children}
    </a>
  );
}

/**
 * An applied filter. The link goes to the same page WITHOUT this filter; `removeLabel` is the whole accessible name
 * ("Remove filter: In stock"), so the × is never the only cue.
 */
export function RemovableChip({
  href,
  label,
  removeLabel,
  className,
}: {
  href: string;
  label: string;
  removeLabel: string;
  className?: string;
}) {
  return (
    <a
      href={href}
      aria-label={removeLabel}
      className={cn(
        chipBase,
        "max-w-full border-primary/30 bg-primary/10 pr-3 text-foreground hover:bg-primary/15",
        className,
      )}
    >
      <span className="truncate">{label}</span>
      <X aria-hidden="true" className="size-4 shrink-0 text-primary" />
    </a>
  );
}
