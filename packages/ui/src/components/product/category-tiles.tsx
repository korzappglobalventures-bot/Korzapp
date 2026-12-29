import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * Category tiles: a cream tile with an icon (or a picture) and a two-line label under it, the category grid of the
 * quick-commerce references (docs/BRAND.md section 8).
 *
 * Layout, whatever the number of categories (no JavaScript): ONE row that scrolls sideways and snaps to a tile. The
 * next tile always peeks in, so it reads as scrollable; with few categories the row simply fits. On a phone the scrollbar
 * is hidden (swipe); from sm up a thin one shows, so a mouse user can drag it too.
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
        // one row, bleeds to the screen edge on a phone, snaps to a tile; ~4.3 / 5.5 / 7 / 9.5 tiles in view
        "-mx-4 grid snap-x snap-proximity auto-cols-[22%] grid-flow-col grid-rows-1 gap-x-3 overflow-x-auto overscroll-x-contain px-4 py-1 scroll-px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        "sm:mx-0 sm:auto-cols-[17%] sm:gap-x-4 sm:px-1 sm:pb-3 sm:scroll-px-1 sm:[scrollbar-width:thin] sm:[&::-webkit-scrollbar]:block",
        "md:auto-cols-[14%] lg:auto-cols-[10.4%]",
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
    <li className="min-w-0 snap-start">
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
