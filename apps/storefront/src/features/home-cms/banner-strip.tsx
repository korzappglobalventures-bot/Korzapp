"use client";

import { useRef } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "@korza/ui";

/** The banner is as wide as the page content: the window up to the page's maximum width. */
export const BANNER_SIZES = "(min-width: 1280px) 1280px, 100vw";

export type StripSlide = {
  id: string;
  imageUrl: string;
  /** Present when the picture has smaller copies (migration 0218); an older banner has only the one file. */
  srcSet?: string;
  alt: string;
  label: string | null;
  href: string;
  external: boolean;
};

/**
 * Banner strip: a scroll-snap row (swipe or the arrows), one banner per screen, NO autoplay, so there is no motion to pause.
 * With one banner the arrows are left out. The arrows scroll by one slide and respect "reduce motion".
 */
export function BannerStrip({
  slides,
  label,
  prevLabel,
  nextLabel,
}: {
  slides: StripSlide[];
  label: string;
  prevLabel: string;
  nextLabel: string;
}) {
  const row = useRef<HTMLUListElement>(null);
  const go = (dir: -1 | 1) => {
    const el = row.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * el.clientWidth, behavior: reduce ? "auto" : "smooth" });
  };
  if (slides.length === 0) return null;
  return (
    <section aria-roledescription="carousel" aria-label={label} className="relative">
      <ul
        ref={row}
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth motion-reduce:scroll-auto [scrollbar-width:none]"
      >
        {slides.map((s, i) => {
          const inner = (
            <>
              <img
                src={s.imageUrl}
                {...(s.srcSet ? { srcSet: s.srcSet, sizes: BANNER_SIZES } : {})}
                alt={s.alt}
                width={1200}
                height={450}
                decoding="async"
                className="aspect-[2/1] w-full rounded-2xl bg-muted object-cover md:aspect-[3/1]"
                {...(i === 0 ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
              />
              {s.label ? (
                <span className="absolute bottom-3 left-3 rounded-md bg-background/90 px-3 py-1.5 text-sm font-medium">
                  {s.label}
                </span>
              ) : null}
            </>
          );
          return (
            <li
              key={s.id}
              aria-roledescription="slide"
              aria-label={`${i + 1} / ${slides.length}`}
              className="relative w-full shrink-0 snap-start"
            >
              {s.external ? (
                <a href={s.href} rel="noopener noreferrer" className="relative block">
                  {inner}
                </a>
              ) : (
                <Link href={s.href} className="relative block">
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {slides.length > 1 ? (
        <div className="mt-2 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label={prevLabel}
            className="inline-flex size-11 items-center justify-center rounded-md border border-border hover:bg-accent"
          >
            <ChevronLeft aria-hidden="true" className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label={nextLabel}
            className="inline-flex size-11 items-center justify-center rounded-md border border-border hover:bg-accent"
          >
            <ChevronRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      ) : null}
    </section>
  );
}
