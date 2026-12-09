import { Loader2 } from "lucide-react";
import { cn } from "../../lib/cn";

/** Inline spinner. Spinners live inside buttons only; lists and cards use skeletons (DESIGN 1.8). */
export function Spinner({ className }: { className?: string }) {
  return (
    <Loader2
      aria-hidden="true"
      className={cn("size-4 animate-spin motion-reduce:animate-none", className)}
    />
  );
}
