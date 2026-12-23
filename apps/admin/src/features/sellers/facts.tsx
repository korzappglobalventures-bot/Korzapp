import { Card, cn } from "@korza/ui";
import type { ReactNode } from "react";

/**
 * One look for record facts on the seller and KYC pages (backlog people-catalog-13): a card with its heading
 * inside, then label-left / value-right rows. Chips never go inside the heading.
 */
export function FactCard({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("space-y-2 p-4", className)}>
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </Card>
  );
}

/** The rows of a FactCard. */
export function FactList({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-border">{children}</dl>;
}

/** One fact: label on the left, value on the right (stacked on a phone when the value is long). */
export function Fact({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium break-words">{value}</dd>
    </div>
  );
}
