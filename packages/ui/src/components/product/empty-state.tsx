import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/** Errors pass role="alert" so they are announced; empty results use the default "status". */
export function EmptyState({
  title,
  hint,
  action,
  role = "status",
  className,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  role?: "status" | "alert";
  className?: string;
}) {
  return (
    <div
      role={role}
      className={cn("flex flex-col items-center gap-2 px-4 py-12 text-center", className)}
    >
      <p className="text-lg font-medium">{title}</p>
      {hint ? <p className="max-w-prose text-base text-muted-foreground">{hint}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
