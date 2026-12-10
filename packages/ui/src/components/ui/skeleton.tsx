import { cn } from "../../lib/cn";

/** Loading placeholder block. Decorative; the page announces loading state itself. */
export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted motion-reduce:animate-none", className)}
    />
  );
}
