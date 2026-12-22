import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/**
 * Loading placeholder block. Decorative; the page announces loading state itself. Other div attributes are
 * passed through, so a caller's `aria-busy` (the loading marker on a region drawn as one block) is not lost.
 */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      {...props}
      className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)}
    />
  );
}
