import { cn } from "../../lib/cn";

/** No discount percentage by design: the prior-price rule is not satisfiable yet (DESIGN 3.1). */
export function PriceBlock({
  priceLabel,
  mrpLabel,
  fromLabel,
  taxNote,
  className,
}: {
  priceLabel: string;
  mrpLabel?: string;
  fromLabel?: string;
  taxNote?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5 tabular-nums", className)}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        {fromLabel ? <span className="text-sm text-muted-foreground">{fromLabel}</span> : null}
        <span className="text-2xl font-bold">{priceLabel}</span>
        {mrpLabel ? <s className="text-base text-muted-foreground">{mrpLabel}</s> : null}
      </div>
      {taxNote ? <span className="text-xs text-muted-foreground">{taxNote}</span> : null}
    </div>
  );
}
