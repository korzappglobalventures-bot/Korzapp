import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { useId } from "react";
import { cn } from "../../lib/cn";
import { choiceControlClassName, choiceRowClassName } from "./checkbox";
import { FieldErrorRow, RequiredMark } from "./field";

export interface RadioProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  hint?: ReactNode;
  ref?: Ref<HTMLInputElement> | undefined;
}

/** One native radio in brand teal with its label as the tap target. Usually rendered by RadioGroup. */
export function Radio({ label, hint, className, id, ref, ...props }: RadioProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <label htmlFor={inputId} className={cn(choiceRowClassName, className)}>
      <input
        ref={ref}
        id={inputId}
        type="radio"
        className={choiceControlClassName}
        aria-labelledby={`${inputId}-label`}
        aria-describedby={hintId}
        {...props}
      />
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

export interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string> {
  /** The question, shown as the fieldset legend. */
  legend: ReactNode;
  /** Shared `name` of the radios (one group per form). */
  name: string;
  options: readonly RadioOption<T>[];
  value: T | null | undefined;
  onValueChange: (value: T) => void;
  hint?: ReactNode;
  /** Already translated; shown under the options exactly like Field's error. */
  error?: ReactNode;
  required?: boolean;
  /** Words such as "(optional)" shown after the legend when not required; see Field. */
  optionalLabel?: ReactNode;
  disabled?: boolean;
  /** Lay options in a row from 640 px (short options such as Yes / No). */
  inline?: boolean;
  className?: string;
}

/**
 * A labelled set of radios as a `<fieldset>` with a `<legend>` (docs/DESIGN.md 3.6). Required is marked the same
 * way as Field (a `*` hidden from screen readers); the radios carry `required` (aria-required is not allowed on a
 * fieldset's group role, axe aria-allowed-attr); the error row matches Field's.
 *
 * @example <RadioGroup legend="Who delivers?" name="mode" options={[{ value: "self", label: "I deliver" }]} value={mode} onValueChange={setMode} />
 */
export function RadioGroup<T extends string>({
  legend,
  name,
  options,
  value,
  onValueChange,
  hint,
  error,
  required,
  optionalLabel,
  disabled,
  inline = false,
  className,
}: RadioGroupProps<T>) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ");
  return (
    <fieldset
      className={cn("space-y-2", className)}
      aria-describedby={describedBy || undefined}
      aria-invalid={error ? true : undefined}
      disabled={disabled}
    >
      <legend className="mb-1 text-sm font-medium">
        {legend}
        <RequiredMark required={required} optionalLabel={optionalLabel} />
      </legend>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <div className={cn("flex flex-col", inline && "sm:flex-row sm:flex-wrap sm:gap-x-6")}>
        {options.map((o) => (
          <Radio
            key={o.value}
            name={name}
            value={o.value}
            label={o.label}
            hint={o.hint}
            checked={value === o.value}
            disabled={o.disabled}
            required={required}
            aria-invalid={error ? true : undefined}
            onChange={() => onValueChange(o.value)}
          />
        ))}
      </div>
      {error ? <FieldErrorRow id={errorId}>{error}</FieldErrorRow> : null}
    </fieldset>
  );
}
