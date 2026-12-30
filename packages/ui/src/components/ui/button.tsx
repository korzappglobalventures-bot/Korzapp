import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, Ref } from "react";
import { cn } from "../../lib/cn";
import { Spinner } from "./spinner";

// Variants and sizes per docs/DESIGN.md 3.5 and 1.5. Heights are the Korza touch-target standard:
// 44 px storefront (default), 48 px seller (lg), 56 px delivery mode (xl); `sm` is admin density.
export const buttonVariants = cva(
  [
    "inline-flex items-center justify-center gap-2 rounded-md text-base font-medium whitespace-nowrap",
    "transition-colors motion-reduce:transition-none",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    "disabled:pointer-events-none disabled:opacity-60 aria-disabled:pointer-events-none aria-disabled:opacity-60",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        outline: "border border-border bg-background hover:bg-accent hover:text-accent-foreground",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive-hover",
        link: "h-auto min-h-[max(2.75rem,var(--target-min,0px))] px-1 text-primary underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-[max(2.25rem,var(--target-min,0px))] px-3 text-sm",
        default: "h-[max(2.75rem,var(--target-min,0px))] px-4",
        lg: "h-[max(3rem,var(--target-min,0px))] px-5",
        xl: "h-14 px-6 text-lg",
      },
      block: { true: "w-full", false: "" },
    },
    defaultVariants: { variant: "default", size: "default", block: false },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /**
   * Shows a spinner next to the label and blocks activation. The caller passes the busy label as
   * children ("Placing order…"), so the text is translated and says what is happening.
   * Uses aria-disabled rather than `disabled` so keyboard focus is not lost mid-request.
   */
  loading?: boolean;
  ref?: Ref<HTMLButtonElement> | undefined;
}

export function Button({
  className,
  variant,
  size,
  block,
  loading = false,
  type = "button",
  onClick,
  children,
  ref,
  ...props
}: ButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, block }), className)}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      // No handler at all unless there is something to guard or call: a plain submit button must also render inside a Server Component
      // (React refuses an event handler there), as the diet / material filter bar on the category and shop pages does.
      onClick={
        loading || onClick
          ? (event) => {
              if (loading) {
                event.preventDefault();
                return;
              }
              onClick?.(event);
            }
          : undefined
      }
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}
