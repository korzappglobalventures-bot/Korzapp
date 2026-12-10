import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Responsive grid: 2 / 3 / 4 / 5 columns. Callers wrap each child in ProductGridItem. */
export function ProductGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- keeps list semantics in Safari/VoiceOver when list-style is none
    <ul
      role="list"
      className={cn(
        "grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-4 xl:grid-cols-5",
        className,
      )}
    >
      {children}
    </ul>
  );
}

export function ProductGridItem({ children }: { children: ReactNode }) {
  return <li className="min-w-0">{children}</li>;
}
