"use client";

import { Delete, X } from "lucide-react";
import type { InputHTMLAttributes, Ref } from "react";
import { cn } from "../../lib/cn";

export interface CodeKeypadProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "maxLength" | "size" | "ref"
> {
  /** The digits typed so far (never more than `maxDigits`). */
  value: string;
  /** Receives the new value after every key press, typed digit or paste (digits only, cut to `maxDigits`). */
  onValueChange: (value: string) => void;
  /** How many digits the code has (a delivery code is 6). */
  maxDigits: number;
  /** Accessible name of the delete-one-digit key, from the app ("Delete last digit"). */
  deleteLabel: string;
  /** Accessible name of the clear key, from the app ("Clear code"). */
  clearLabel: string;
  /** Turns the whole pad off (while a code is being checked, or while the code is locked). */
  disabled?: boolean | undefined;
  /** The display field, for focusing it after a wrong code. */
  inputRef?: Ref<HTMLInputElement> | undefined;
  className?: string | undefined;
}

const digitsOnly = (raw: string) => raw.replace(/\D/g, "");

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

const keyClass = cn(
  "flex h-16 min-h-16 select-none items-center justify-center rounded-xl border-2 border-border bg-card",
  "text-2xl font-semibold text-foreground tabular-nums",
  // press feedback within one frame: no transition, a plain colour change while the key is down
  "active:bg-muted",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
  "disabled:cursor-not-allowed disabled:opacity-60",
);

/**
 * The delivery-mode code pad (docs/DESIGN.md 2.3, MISSING.md item 25): a large display of the digits typed so far and
 * a 4 x 3 pad of keys at least 64 px square with 24 px digits, for one thumb in sunlight. The display is a real text
 * field (`inputMode="none"`, so a phone does not raise its own keyboard over the pad): a keyboard, a paste or a screen
 * reader can still type into it, and a `Field` can label it and tie its error to it (spread the `control` props).
 *
 * Every word comes from the app (`deleteLabel`, `clearLabel`); the digit keys name themselves.
 *
 * @example
 * <Field label="Customer's code" error={err}>{(control) => (
 *   <CodeKeypad {...control} value={code} onValueChange={setCode} maxDigits={6}
 *     deleteLabel="Delete last digit" clearLabel="Clear code" />
 * )}</Field>
 */
export function CodeKeypad({
  value,
  onValueChange,
  maxDigits,
  deleteLabel,
  clearLabel,
  disabled = false,
  inputRef,
  className,
  ...inputProps
}: CodeKeypadProps) {
  const set = (next: string) => onValueChange(digitsOnly(next).slice(0, maxDigits));
  const press = (digit: string) => {
    if (value.length < maxDigits) set(value + digit);
  };
  const full = value.length >= maxDigits;

  return (
    <div className={cn("space-y-3", className)}>
      <input
        ref={inputRef}
        type="text"
        inputMode="none"
        autoComplete="one-time-code"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled}
        value={value}
        onChange={(e) => set(e.target.value)}
        className={cn(
          "h-16 w-full rounded-xl border-2 border-input bg-background px-4 text-center",
          "font-mono text-3xl font-semibold tracking-[0.5em] text-foreground tabular-nums",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          "aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-60",
        )}
        {...inputProps}
      />
      <div className="grid grid-cols-3 gap-3" data-code-keypad="">
        {KEYS.map((k) => (
          <button
            key={k}
            type="button"
            className={keyClass}
            disabled={disabled || full}
            onClick={() => press(k)}
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          className={keyClass}
          aria-label={clearLabel}
          title={clearLabel}
          disabled={disabled || value.length === 0}
          onClick={() => set("")}
        >
          <X aria-hidden="true" className="size-7" />
        </button>
        <button
          type="button"
          className={keyClass}
          disabled={disabled || full}
          onClick={() => press("0")}
        >
          0
        </button>
        <button
          type="button"
          className={keyClass}
          aria-label={deleteLabel}
          title={deleteLabel}
          disabled={disabled || value.length === 0}
          onClick={() => set(value.slice(0, -1))}
        >
          <Delete aria-hidden="true" className="size-7" />
        </button>
      </div>
    </div>
  );
}
