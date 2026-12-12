import { cn } from "../../lib/cn";

/**
 * No discount percentage by design (DESIGN 3.1). `priorLabel` is the already-formatted "lowest price in the
 * 30 days before this price" line; the caller passes it only for a real, recent drop (0072), never invented.
 */
export function PriceBlock({
  priceLabel,
  mrpLabel,
  fromLabel,
  taxNote,
  priorLabel,
  className,
}: {
  priceLabel: string;
  mrpLabel?: string;
  fromLabel?: string;
  taxNote?: string;
  priorLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5 tabular-nums", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {fromLabel ? <span className="text-sm text-muted-foreground">{fromLabel}</span> : null}
        <span className="text-2xl font-bold">{priceLabel}</span>
        {mrpLabel ? <s className="text-base text-muted-foreground">{mrpLabel}</s> : null}
      </div>
      {priorLabel ? <span className="text-sm text-muted-foreground">{priorLabel}</span> : null}
      {taxNote ? <span className="text-xs text-muted-foreground">{taxNote}</span> : null}
    </div>
  );
}
