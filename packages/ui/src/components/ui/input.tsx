import { cva, type VariantProps } from "class-variance-authority";
import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "../../lib/cn";

/**
 * Heights match Button's sizes (docs/DESIGN.md touch targets): 44 px default (storefront, admin),
 * 48 px lg (seller). Text stays 16 px at both sizes on purpose: anything smaller makes iOS Safari
 * zoom the page when the field is focused.
 */
export const inputVariants = cva(
  [
    "w-full rounded-md border border-input bg-background px-3 text-base text-foreground",
    "placeholder:text-muted-foreground",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
    "aria-invalid:border-destructive",
    "disabled:cursor-not-allowed disabled:opacity-60",
  ],
  {
    variants: {
      size: {
        default: "h-[max(2.75rem,var(--target-min,0px))]",
        lg: "h-[max(3rem,var(--target-min,0px))]",
      },
    },
    defaultVariants: { size: "default" },
  },
);

/** The default-size classes, kept for callers that style a non-`input` element like an input. */
export const inputClassName = inputVariants();

export type InputSize = NonNullable<VariantProps<typeof inputVariants>["size"]>;

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  /** Touch-target height. Not the native `size` attribute (character width), which is not offered. */
  size?: InputSize;
  ref?: Ref<HTMLInputElement> | undefined;
}

export function Input({ className, size, ref, ...props }: InputProps) {
  return <input ref={ref} className={cn(inputVariants({ size }), className)} {...props} />;
}
