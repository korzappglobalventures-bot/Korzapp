import type { InputHTMLAttributes, Ref } from "react";
import { Input } from "./input";

export interface DigitsInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "maxLength"
> {
  value: string;
  /** Receives the sanitised value on every keystroke, paste and autofill. */
  onValueChange: (value: string) => void;
  /** Maximum number of digits kept. Applied after sanitising, so a pasted "+91 98765 43210" works. */
  maxDigits: number;
  /**
   * Turns raw text into the stored value. Defaults to "digits only". Pass `toNationalDigits` for
   * a phone field so a pasted country code is dropped instead of eating the 10 digits.
   */
  sanitize?: (raw: string) => string;
  ref?: Ref<HTMLInputElement> | undefined;
}

const digitsOnly = (raw: string) => raw.replace(/\D/g, "");

/**
 * The only way to take phone, OTP, pincode, age or quantity input (docs/RULES.md section 8:
 * never `type="number"`, which accepts e, +, - and scroll-wheel changes). `type="text"` with a
 * numeric keypad hint, digits stripped on type, paste and autofill. No native `maxLength`, because
 * the browser would truncate a pasted value before we could clean it.
 */
export function DigitsInput({
  value,
  onValueChange,
  maxDigits,
  sanitize = digitsOnly,
  ref,
  ...props
}: DigitsInputProps) {
  return (
    <Input
      ref={ref}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(event) => onValueChange(sanitize(event.target.value).slice(0, maxDigits))}
      {...props}
    />
  );
}
