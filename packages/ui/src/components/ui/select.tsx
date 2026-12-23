import { ChevronDown } from "lucide-react";
import type { Ref, SelectHTMLAttributes } from "react";
import { cn } from "../../lib/cn";
import { inputVariants, type InputSize } from "./input";

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "size"> {
  /** Touch-target height, same scale as Input. */
  size?: InputSize;
  /** Classes for the wrapper (width, margins); `className` styles the select itself. */
  wrapperClassName?: string;
  ref?: Ref<HTMLSelectElement> | undefined;
}

/**
 * A native `<select>` that looks like Input: same height, border, 16 px text (no iOS zoom), focus ring and
 * invalid border, with one chevron (docs/DESIGN.md 3.6). Native on purpose: the phone's own picker, works
 * without JavaScript, and Field's ids and aria attributes spread straight onto it.
 *
 * @example <Field label="Category" required>{(c) => <Select {...c} value={v} onChange={(e) => setV(e.target.value)}><option value="">Choose…</option></Select>}</Field>
 */
export function Select({
  className,
  wrapperClassName,
  size,
  ref,
  children,
  ...props
}: SelectProps) {
  return (
    <div className={cn("relative w-full", wrapperClassName)}>
      <select
        ref={ref}
        className={cn(inputVariants({ size }), "cursor-pointer appearance-none pr-10", className)}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}
