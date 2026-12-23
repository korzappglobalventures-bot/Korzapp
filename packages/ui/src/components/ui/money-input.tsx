"use client";

import { useState, type Ref } from "react";
import { cn } from "../../lib/cn";
import { groupRupees, parseRupeesToPaise, plainRupees, sanitizeRupees } from "../../lib/money";
import { Input, type InputProps } from "./input";

export interface MoneyInputProps extends Omit<
  InputProps,
  "value" | "defaultValue" | "onChange" | "type" | "inputMode" | "ref"
> {
  /** The amount in paise (integer), or null when empty. */
  valuePaise: number | null;
  /** Receives paise on every keystroke (null while empty or only "."). */
  onValuePaiseChange: (paise: number | null) => void;
  /** Classes for the wrapper that holds the ₹ sign. */
  wrapperClassName?: string;
  ref?: Ref<HTMLInputElement> | undefined;
}

/**
 * Money entry (docs/DESIGN.md 3.6): the person types rupees ("1250.50"), the value is integer paise. A ₹ sign sits
 * inside the field, the keypad is decimal (`inputMode="decimal"`, never `type="number"`), letters, signs and a
 * second point are dropped, at most two decimals are kept, and the amount is grouped the Indian way on blur
 * ("1,05,000.50"). Western digits in every language.
 *
 * @example <Field label="Price" required>{(c) => <MoneyInput {...c} valuePaise={p} onValuePaiseChange={setP} />}</Field>
 */
export function MoneyInput({
  valuePaise,
  onValuePaiseChange,
  wrapperClassName,
  className,
  onFocus,
  onBlur,
  ref,
  ...props
}: MoneyInputProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const shown = editing ?? (valuePaise === null ? "" : groupRupees(valuePaise));
  return (
    <div className={cn("relative w-full", wrapperClassName)}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-base text-muted-foreground"
      >
        ₹
      </span>
      <Input
        ref={ref}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        className={cn("pl-8 tabular-nums", className)}
        value={shown}
        onFocus={(event) => {
          setEditing(valuePaise === null ? "" : plainRupees(valuePaise));
          onFocus?.(event);
        }}
        onChange={(event) => {
          const next = sanitizeRupees(event.target.value);
          setEditing(next);
          onValuePaiseChange(parseRupeesToPaise(next));
        }}
        onBlur={(event) => {
          setEditing(null);
          onBlur?.(event);
        }}
        {...props}
      />
    </div>
  );
}
