import { cn } from "../../lib/cn";

/**
 * No discount percentage by design (DESIGN 3.1). `priorLabel` is the already-formatted "lowest price in the
 * 30 days before this price" line; the caller passes it only for a real, recent drop (0069), never invented.
 */
export function PriceBlock({
  priceLabel,
  mrpLabel,
  mrpPrefix,
  fromLabel,
  taxNote,
  priorLabel,
  className,
}: {
  priceLabel: string;
  mrpLabel?: string;
  /** The word before the struck price, e.g. "MRP", so it reads as the MRP and not as a second price. Only the number is struck. */
  mrpPrefix?: string;
  fromLabel?: string;
  taxNote?: string;
  priorLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5 tabular-nums", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {fromLabel ? <span className="text-sm text-muted-foreground">{fromLabel}</span> : null}
        <span className="text-3xl font-bold">{priceLabel}</span>
        {mrpLabel ? (
          <span className="text-base text-muted-foreground">
            {mrpPrefix ? `${mrpPrefix} ` : null}
            <s className="tabular-nums">{mrpLabel}</s>
          </span>
        ) : null}
      </div>
      {priorLabel ? <span className="text-sm text-muted-foreground">{priorLabel}</span> : null}
      {taxNote ? <span className="text-xs text-muted-foreground">{taxNote}</span> : null}
    </div>
  );
}
