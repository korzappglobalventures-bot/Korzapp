import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * Category tiles: a cream tile with an icon (or a picture) and a two-line label under it, the category grid of the
 * quick-commerce references (docs/BRAND.md section 8). 4 per row on a phone, up to 8 on a wide screen.
 */
export function CategoryTiles({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- keeps list semantics in Safari/VoiceOver when list-style is none
    <ul
      role="list"
      className={cn(
        "grid grid-cols-4 gap-x-3 gap-y-4 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8",
        className,
      )}
    >
      {children}
    </ul>
  );
}

/** One tile. The whole tile is one link. `icon` is decorative (the label names the category). */
export function CategoryTile({
  href,
  label,
  icon,
  className,
}: {
  href: string;
  label: string;
  icon: ReactNode;
  className?: string;
}) {
  return (
    <li className="min-w-0">
      <a
        href={href}
        className={cn(
          "group flex flex-col items-center gap-2 rounded-xl text-center",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className="flex aspect-square w-full items-center justify-center rounded-2xl bg-secondary text-primary transition-colors group-hover:bg-primary/10 motion-reduce:transition-none [&_svg]:size-7 sm:[&_svg]:size-8"
        >
          {icon}
        </span>
        <span className="line-clamp-2 text-xs font-medium leading-snug sm:text-sm">{label}</span>
      </a>
    </li>
  );
}
