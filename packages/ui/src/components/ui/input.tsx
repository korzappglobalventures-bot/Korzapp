import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "../../lib/cn";

/** 16 px text on purpose: anything smaller makes iOS Safari zoom the page when the field is focused. */
export const inputClassName = cn(
  "h-11 w-full rounded-md border border-input bg-background px-3 text-base text-foreground",
  "placeholder:text-muted-foreground",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  "aria-invalid:border-destructive",
  "disabled:cursor-not-allowed disabled:opacity-60",
);

export function Input({
  className,
  ref,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> | undefined }) {
  return <input ref={ref} className={cn(inputClassName, className)} {...props} />;
}
