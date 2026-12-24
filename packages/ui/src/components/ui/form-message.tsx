import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * The result of a form action, placed right next to the button that was pressed (wave 1 T1): "Saved", "Could not
 * save. Check your connection and try again." Success is polite (role="status"), an error is announced at once
 * (role="alert"). Errors on money actions stay on screen (DESIGN 3.4), so use this, not a toast alone.
 * Render it always (with `children` null when there is nothing to say) so the live region exists before the text.
 *
 * @example <div className="flex items-center gap-3"><Button type="submit">Save</Button><FormMessage tone={state.tone}>{state.text}</FormMessage></div>
 */
export function FormMessage({
  tone = "success",
  id,
  className,
  children,
}: {
  tone?: "success" | "error";
  id?: string | undefined;
  className?: string | undefined;
  children?: ReactNode;
}) {
  const Icon = tone === "error" ? AlertCircle : CheckCircle2;
  const has = children !== null && children !== undefined && children !== false && children !== "";
  return (
    <p
      id={id}
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-1.5 text-sm",
        tone === "error" ? "text-destructive" : "text-foreground",
        !has && "sr-only",
        className,
      )}
    >
      {has ? (
        <>
          <Icon
            aria-hidden="true"
            className={cn("mt-0.5 size-4 shrink-0", tone === "error" ? "" : "text-success")}
          />
          <span>{children}</span>
        </>
      ) : null}
    </p>
  );
}
