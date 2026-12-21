import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { VerifiedMakerBadge } from "./verified-maker-badge";

export interface ProductCardProps {
  href: string;
  title: string;
  priceLabel: string;
  imageUrl?: string | null;
  /** Smaller copies of the image (`url 640w, url 1280w`). The browser picks one with `imageSizes`; `imageUrl` stays the fallback. */
  imageSrcSet?: string;
  /** How wide the image is drawn at each breakpoint. Defaults to the product grid: 2 columns on a phone, about 240 px from 768 px. */
  imageSizes?: string;
  imageAlt?: string;
  sellerName?: string;
  stockLabel?: string;
  stockTone?: "ok" | "warn" | "muted";
  /**
   * Average rating and review count of a product that HAS published reviews. Leave it out otherwise: a card never shows
   * "0 stars". `label` is the whole accessible name ("4.3 out of 5 stars, 12 reviews"); the visible glyph and numbers are
   * hidden from assistive technology so the name is read once, and the number is shown as text so it is not colour alone.
   */
  rating?: { average: string; count: string; label: string };
  /**
   * The Verified Maker mark (DESIGN 6.5), as its translated text. Pass it ONLY for a seller the database reports as verified now;
   * there is no "unverified" state. The mark is a shield shape plus this text, so it never rests on colour alone.
   */
  verifiedMakerLabel?: string;
  /** What the card says about delivery to the visitor's pincode (already translated), for example "Delivers to 560001". Leave it out when unknown. */
  deliveryLabel?: string;
  deliveryTone?: "ok" | "warn" | "muted";
  /** Used instead of `deliveryLabel` when the words arrive after the page loads (the static home page). Must be inline content: the card is one link. */
  deliverySlot?: ReactNode;
  className?: string;
  /** True for a card that is above the fold: its image loads eagerly with high priority (a candidate for the LCP image). */
  priority?: boolean;
  /**
   * An optional control (for example a save-to-wishlist button) laid over the top-right corner of the image. It is a
   * SIBLING of the card link, never inside it, so there is no interactive element nested in another.
   */
  action?: ReactNode;
}

/** Matches ProductGrid: 2 columns under 768 px (about half the screen), 3 to 5 columns of about 210 to 240 px above it. */
export const CARD_IMAGE_SIZES = "(min-width: 768px) 240px, 50vw";

const stockClass = {
  ok: "text-success",
  warn: "text-warning",
  muted: "text-muted-foreground",
} as const;

/** The whole card is one link (one tap target). Strings arrive already translated. */
export function ProductCard({
  href,
  title,
  priceLabel,
  imageUrl,
  imageSrcSet,
  imageSizes = CARD_IMAGE_SIZES,
  imageAlt,
  sellerName,
  stockLabel,
  stockTone = "muted",
  rating,
  verifiedMakerLabel,
  deliveryLabel,
  deliveryTone = "muted",
  deliverySlot,
  className,
  priority = false,
  action,
}: ProductCardProps) {
  const link = (
    <a
      href={href}
      className={cn(
        "group flex min-h-11 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground",
        "transition-colors hover:border-primary/40 motion-reduce:transition-none",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        "h-full",
        action ? undefined : className,
      )}
    >
      <div className="aspect-square w-full overflow-hidden bg-muted">
        {imageUrl ? (
          <img
            src={imageUrl}
            {...(imageSrcSet ? { srcSet: imageSrcSet, sizes: imageSizes } : {})}
            alt={imageAlt ?? ""}
            width={400}
            height={400}
            decoding="async"
            className="size-full object-cover"
            {...(priority ? { fetchPriority: "high" as const } : { loading: "lazy" as const })}
          />
        ) : (
          <div data-testid="image-placeholder" aria-hidden="true" className="size-full bg-muted" />
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-2.5 sm:p-3">
        <span className="line-clamp-2 text-sm font-medium leading-snug sm:text-base">{title}</span>
        {sellerName ? (
          <span className="truncate text-xs text-muted-foreground sm:text-sm">{sellerName}</span>
        ) : null}
        {verifiedMakerLabel ? (
          <VerifiedMakerBadge label={verifiedMakerLabel} className="self-start" />
        ) : null}
        {rating ? (
          <span role="img" aria-label={rating.label} className="flex items-center gap-1 text-sm">
            <span aria-hidden="true" className="text-rating">
              ★
            </span>
            <span aria-hidden="true" className="font-medium tabular-nums">
              {rating.average}
            </span>
            <span aria-hidden="true" className="tabular-nums text-muted-foreground">
              ({rating.count})
            </span>
          </span>
        ) : null}
        <span className="mt-auto pt-1 text-base font-bold tabular-nums sm:text-lg">
          {priceLabel}
        </span>
        {stockLabel ? (
          <span className={cn("text-sm font-medium", stockClass[stockTone])}>{stockLabel}</span>
        ) : null}
        {deliveryLabel ? (
          <span className={cn("text-sm", stockClass[deliveryTone])}>{deliveryLabel}</span>
        ) : (
          (deliverySlot ?? null)
        )}
      </div>
    </a>
  );
  if (!action) return link;
  return (
    <div className={cn("relative h-full", className)}>
      {link}
      <div className="absolute right-1 top-1">{action}</div>
    </div>
  );
}
