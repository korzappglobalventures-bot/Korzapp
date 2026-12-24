import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { useId } from "react";
import { cn } from "../../lib/cn";

/** Box classes shared by Checkbox and Radio: brand teal through accent-color (no browser blue), 20 px box. */
export const choiceControlClassName =
  "mt-0.5 size-5 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-destructive";

/** Row classes: the whole row is the tap target, at least the app's --target-min tall (44 px / 48 px). */
export const choiceRowClassName =
  "flex min-h-[max(2.75rem,var(--target-min,0px))] cursor-pointer items-start gap-3 py-2 text-base has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Visible words beside the box. Omit only when the box sits in a labelled table cell (then pass aria-label). */
  label?: ReactNode;
  /** One line under the label, linked with aria-describedby. */
  hint?: ReactNode;
  ref?: Ref<HTMLInputElement> | undefined;
}

/**
 * A native checkbox in brand teal with its label as one tap target (docs/DESIGN.md 3.6). Consent boxes stay
 * unticked by default (DESIGN 6.1, 6.3): never pass `defaultChecked` for one.
 *
 * @example <Checkbox label="Send me order updates on WhatsApp" checked={on} onChange={(e) => setOn(e.target.checked)} />
 */
export function Checkbox({ label, hint, className, id, ref, ...props }: CheckboxProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const describedBy = [props["aria-describedby"], hintId].filter(Boolean).join(" ") || undefined;
  const input = (
    <input
      ref={ref}
      id={inputId}
      type="checkbox"
      className={cn(choiceControlClassName, label ? null : className)}
      {...props}
      aria-labelledby={label ? `${inputId}-label` : props["aria-labelledby"]}
      aria-describedby={describedBy}
    />
  );
  if (!label) return input;
  return (
    <label htmlFor={inputId} className={cn(choiceRowClassName, className)}>
      {input}
      <span className="min-w-0">
        <span id={`${inputId}-label`} className="block">
          {label}
        </span>
        {hint ? (
          <span id={hintId} className="block text-sm text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </span>
    </label>
  );
}
