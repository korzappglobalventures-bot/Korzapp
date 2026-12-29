import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

const GRID = "grid grid-cols-4 gap-x-3 gap-y-4 sm:gap-x-4 sm:gap-y-5 md:grid-cols-8";

/**
 * Category tiles: a cream tile with an icon (or a picture) and a two-line label under it, the category grid of the
 * quick-commerce references (docs/BRAND.md section 8).
 *
 * `children` are the main tiles, always visible: 4 per row on a phone (two rows for 8), 8 in one row from md up.
 * `more` are the rest; they sit behind a "See more" control (a native <details>, so no JavaScript and it works with a
 * keyboard and a screen reader). With no `more`, nothing extra is drawn.
 */
export function CategoryTiles({
  children,
  more,
  moreLabel,
  lessLabel,
  className,
}: {
  children: ReactNode;
  more?: ReactNode;
  moreLabel?: string;
  lessLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- keeps list semantics in Safari/VoiceOver when list-style is none */}
      <ul role="list" className={GRID}>
        {children}
      </ul>
      {more && moreLabel && lessLabel ? (
        <details className="group flex flex-col gap-4">
          <summary
            className={cn(
              "mx-auto flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-full border border-border px-5 text-sm font-medium text-primary",
              "hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden",
            )}
          >
            <span className="group-open:hidden">{moreLabel}</span>
            <span className="hidden group-open:inline">{lessLabel}</span>
            <span
              aria-hidden="true"
              className="ml-1 text-xs transition-transform group-open:rotate-180 motion-reduce:transition-none"
            >
              ▾
            </span>
          </summary>
          {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- same reason as above */}
          <ul role="list" className={GRID}>
            {more}
          </ul>
        </details>
      ) : null}
    </div>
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
          "group flex flex-col items-center gap-2 rounded-2xl text-center",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex aspect-square w-full items-center justify-center rounded-2xl bg-secondary text-primary ring-1 ring-inset ring-border/60 sm:aspect-[6/5]",
            "transition-[background-color,box-shadow,transform] duration-150 group-hover:bg-primary/10 group-hover:ring-primary/30 group-active:scale-95",
            "motion-reduce:transition-none motion-reduce:group-active:scale-100",
            "[&_svg]:size-8 [&_svg]:stroke-[1.6] sm:[&_svg]:size-9",
          )}
        >
          {icon}
        </span>
        <span className="line-clamp-2 min-h-[2.5em] text-xs font-medium leading-snug sm:text-[13px]">
          {label}
        </span>
      </a>
    </li>
  );
}
