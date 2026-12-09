import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";

const variants = {
  error: {
    icon: AlertCircle,
    box: "border-destructive/50 bg-destructive/10",
    icon_: "text-destructive",
  },
  success: { icon: CheckCircle2, box: "border-success/50 bg-success/10", icon_: "text-success" },
  info: { icon: Info, box: "border-info/50 bg-info/10", icon_: "text-info" },
} as const;

/**
 * Inline message. State is carried by an icon and the text, never colour alone (WCAG 1.4.1).
 * Errors use role="alert" (announced at once); success and info use role="status" (polite).
 * Errors on money actions must also stay on screen, so this is inline, not a toast (DESIGN 3.4).
 */
export function Alert({
  variant = "info",
  className,
  children,
}: {
  variant?: keyof typeof variants;
  className?: string;
  children: ReactNode;
}) {
  const { icon: Icon, box, icon_ } = variants[variant];
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm",
        box,
        className,
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", icon_)} />
      <div>{children}</div>
    </div>
  );
}
