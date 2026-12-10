"use client";

import { Alert } from "@korza/ui";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Inline result of an action. Errors take focus when they appear (so keyboard and screen-reader
 * users land on what went wrong); success never moves focus. Re-key it per result so each new
 * error is focused and announced again.
 */
export function ActionMessage({
  variant,
  children,
  className,
}: {
  variant: "error" | "success" | "info";
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (variant === "error") ref.current?.focus();
  }, [variant]);
  return (
    <div
      ref={ref}
      tabIndex={variant === "error" ? -1 : undefined}
      className="outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Alert variant={variant} {...(className ? { className } : {})}>
        {children}
      </Alert>
    </div>
  );
}
