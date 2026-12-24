import { AlertCircle } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Label } from "./label";

export interface FieldControlProps {
  id: string;
  "aria-describedby": string | undefined;
  "aria-invalid": true | undefined;
  "aria-required": true | undefined;
}

export interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  /** Already translated, says what to do next. Shown under the control and announced. */
  error?: ReactNode;
  required?: boolean;
  /**
   * Words shown after the label of a field that is NOT required, e.g. "(optional)". Pass it on forms where most
   * fields are required; leave it out where most are optional. The `*` for required is always shown.
   */
  optionalLabel?: ReactNode;
  className?: string;
  /** Receives the ids and aria attributes to spread on the control, so label, hint and error stay linked. */
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * The one way to mark a field required or optional (docs/DESIGN.md 3.6): required shows a `*` hidden from
 * screen readers (the control carries aria-required instead); optional shows the app's muted words.
 */
export function RequiredMark({
  required,
  optionalLabel,
}: {
  required?: boolean | undefined;
  optionalLabel?: ReactNode;
}) {
  if (required) return <span aria-hidden="true"> *</span>;
  if (optionalLabel) {
    return <span className="font-normal text-muted-foreground"> {optionalLabel}</span>;
  }
  return null;
}

/** The one error row (icon + destructive text, role="alert"), identical under every control. */
export function FieldErrorRow({ id, children }: { id?: string | undefined; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-sm text-destructive">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** The one hint row style, capped at a readable line length. */
export function FieldHintRow({ id, children }: { id?: string | undefined; children: ReactNode }) {
  return (
    <p id={id} className="max-w-prose text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/**
 * Visible label, optional hint, error under the field (docs/DESIGN.md 3.6). The control gets
 * `aria-describedby` pointing at the hint and the error and `aria-invalid` when there is one.
 * Works with Input, Select, Textarea, MoneyInput, DigitsInput and FileInput.
 *
 * @example <Field label="IFSC" hint="11 characters, like SBIN0001234" error={err} required>{(c) => <Input {...c} />}</Field>
 */
export function Field({
  label,
  hint,
  error,
  required,
  optionalLabel,
  className,
  children,
}: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");

  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>
        {label}
        <RequiredMark required={required} optionalLabel={optionalLabel} />
      </Label>
      {children({
        id,
        "aria-describedby": describedBy || undefined,
        "aria-invalid": error ? true : undefined,
        "aria-required": required ? true : undefined,
      })}
      {hint ? <FieldHintRow id={hintId}>{hint}</FieldHintRow> : null}
      {error ? <FieldErrorRow id={errorId}>{error}</FieldErrorRow> : null}
    </div>
  );
}
