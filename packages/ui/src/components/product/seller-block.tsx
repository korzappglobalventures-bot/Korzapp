import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Card } from "../ui/card";

/**
 * Who sells the product (docs/BRAND.md section 8: the maker's presence is the brand's signature). A round initial stands in
 * for a shop logo; it is decorative, the name is the text. With `href` the name links to the shop, and `actionLabel` adds a
 * second, explicit "Visit shop" link for people who do not expect the name to be a link.
 */
export function SellerBlock({
  heading,
  name,
  details,
  href,
  badge,
  actionLabel,
  className,
}: {
  heading: string;
  name: string;
  details: ReadonlyArray<{ label: string; value: string }>;
  /** When given, the seller name is a link to the shop page (descriptive link text). */
  href?: string;
  /** Optional mark under the name, e.g. the Verified Maker badge. */
  badge?: ReactNode;
  /** Text of an extra link to `href` (for example "Visit shop"); ignored without `href`. */
  actionLabel?: string;
  className?: string;
}) {
  const initial = [...name.trim()][0]?.toLocaleUpperCase() ?? "";
  return (
    <Card className={cn("flex flex-col gap-3 p-4", className)}>
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full bg-secondary text-lg font-bold text-primary"
        >
          {initial}
        </span>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <h2 className="text-sm font-medium text-muted-foreground">{heading}</h2>
          <p className="text-lg font-bold [overflow-wrap:anywhere]">
            {href ? (
              <a href={href} className="underline-offset-4 hover:underline">
                {name}
              </a>
            ) : (
              name
            )}
          </p>
          {badge ?? null}
        </div>
        {href && actionLabel ? (
          <a
            href={href}
            className="inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-sm font-semibold text-primary hover:bg-accent"
          >
            {actionLabel}
          </a>
        ) : null}
      </div>
      {details.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
          {details.map((d) => (
            <div key={d.label} className="contents">
              <dt className="text-muted-foreground">{d.label}</dt>
              <dd className="break-words">{d.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}
