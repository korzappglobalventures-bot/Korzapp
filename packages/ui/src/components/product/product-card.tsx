import { cn } from "../../lib/cn";

export interface ProductCardProps {
  href: string;
  title: string;
  priceLabel: string;
  imageUrl?: string | null;
  imageAlt?: string;
  sellerName?: string;
  stockLabel?: string;
  stockTone?: "ok" | "warn" | "muted";
  className?: string;
}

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
  imageAlt,
  sellerName,
  stockLabel,
  stockTone = "muted",
  className,
}: ProductCardProps) {
  return (
    <a
      href={href}
      className={cn(
        "flex min-h-11 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        className,
      )}
    >
      <div className="aspect-[4/3] w-full bg-muted">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={imageAlt ?? ""}
            width={400}
            height={300}
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <div data-testid="image-placeholder" aria-hidden="true" className="size-full bg-muted" />
        )}
      </div>
      <div className="flex flex-col gap-1 p-3">
        <span className="line-clamp-2 text-base font-medium">{title}</span>
        {sellerName ? (
          <span className="truncate text-sm text-muted-foreground">{sellerName}</span>
        ) : null}
        <span className="text-lg font-bold tabular-nums">{priceLabel}</span>
        {stockLabel ? (
          <span className={cn("text-sm font-medium", stockClass[stockTone])}>{stockLabel}</span>
        ) : null}
      </div>
    </a>
  );
}
