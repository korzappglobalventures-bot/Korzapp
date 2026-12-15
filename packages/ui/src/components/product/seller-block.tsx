import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Card } from "../ui/card";

export function SellerBlock({
  heading,
  name,
  details,
  href,
  badge,
  className,
}: {
  heading: string;
  name: string;
  details: ReadonlyArray<{ label: string; value: string }>;
  /** When given, the seller name is a link to the shop page (descriptive link text). */
  href?: string;
  /** Optional mark under the name, e.g. the Verified Maker badge. */
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("flex flex-col gap-3 p-4", className)}>
      <h2 className="text-sm font-medium text-muted-foreground">{heading}</h2>
      <p className="text-lg font-bold">
        {href ? (
          <a
            href={href}
            className="inline-flex min-h-11 items-center underline-offset-4 hover:underline"
          >
            {name}
          </a>
        ) : (
          name
        )}
      </p>
      {badge ?? null}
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
