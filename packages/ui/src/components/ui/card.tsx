import type { HTMLAttributes } from "react";
import { cn } from "../../lib/cn";

/** One level of card only: never nest a card inside a card (frontend-design-direction anti-pattern). */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("rounded-xl border border-border bg-card text-card-foreground", className)}
      {...props}
    />
  );
}
