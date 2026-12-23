import { Check } from "lucide-react";
import { useId, type ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface FilterPillOption<T extends string> {
  value: T;
  /** Already translated. */
  label: ReactNode;
  /** Optional count shown after the label ("Pending 12"). */
  count?: number | undefined;
}

interface Base<T extends string> {
  /** Visible group label, e.g. "Status". Also the group's accessible name. */
  label: string;
  /** Hide the label visually (it stays the accessible name). Use only when a heading right above says the same. */
  hideLabel?: boolean;
  options: readonly FilterPillOption<T>[];
  className?: string | undefined;
}

export type FilterPillsProps<T extends string> = Base<T> &
  (
    | { mode?: "single"; value: T; onValueChange: (value: T) => void }
    | { mode: "multi"; values: readonly T[]; onValuesChange: (values: T[]) => void }
  );

/**
 * Pills that narrow a list (docs/DESIGN.md 6.4, wave 1 T6): a labelled group of buttons with aria-pressed, not
 * tabs. "single" (default) keeps exactly one pressed (include an "All" option); "multi" toggles each. The pressed
 * pill is tinted teal with a check mark, so the state never rests on colour alone. Wraps on narrow screens.
 *
 * @example <FilterPills label="Status" options={[{ value: "all", label: "All" }, { value: "pending", label: "Pending", count: 4 }]} value={status} onValueChange={setStatus} />
 */
export function FilterPills<T extends string>(props: FilterPillsProps<T>) {
  const { label, hideLabel = false, options, className } = props;
  const id = useId();
  const isPressed = (v: T) =>
    props.mode === "multi" ? props.values.includes(v) : props.value === v;
  const toggle = (v: T) => {
    if (props.mode === "multi") {
      props.onValuesChange(
        props.values.includes(v) ? props.values.filter((x) => x !== v) : [...props.values, v],
      );
    } else if (props.value !== v) {
      props.onValueChange(v);
    }
  };
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      className={cn("flex flex-wrap items-center gap-2", className)}
    >
      <span
        id={`${id}-label`}
        className={cn("me-1 text-sm font-medium text-muted-foreground", hideLabel && "sr-only")}
      >
        {label}
      </span>
      {options.map((o) => {
        const pressed = isPressed(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={pressed}
            onClick={() => toggle(o.value)}
            className={cn(
              "inline-flex min-h-[max(2.75rem,var(--target-min,0px))] items-center gap-1.5 rounded-full border px-4 text-sm font-medium",
              "transition-colors motion-reduce:transition-none",
              pressed
                ? "border-primary bg-primary/10 text-foreground"
                : "border-border bg-background hover:border-primary/40 hover:bg-secondary",
            )}
          >
            {pressed ? <Check aria-hidden="true" className="size-4 text-primary" /> : null}
            {o.label}
            {o.count !== undefined ? (
              <span className="tabular-nums text-muted-foreground">{o.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
