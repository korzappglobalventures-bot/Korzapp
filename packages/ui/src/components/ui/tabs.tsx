"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/cn";

export interface TabItem<T extends string> {
  value: T;
  /** Already translated; may include a count ("Alerts (3)"). */
  label: ReactNode;
}

export interface TabsProps<T extends string> {
  /** Accessible name of the tab list, e.g. the page title. */
  label: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** The selected tab's panel. Rendered once, in the ONE tabpanel every tab controls. */
  children: ReactNode;
  className?: string | undefined;
  /** Classes for the panel. */
  panelClassName?: string | undefined;
}

/**
 * The one tab strip in every app (docs/DESIGN.md 6.4, wave 1 T6): role="tablist" with role="tab" buttons, roving
 * tabindex, Arrow Left/Right, Home and End move AND select (automatic activation), every tab's aria-controls points
 * at ONE tabpanel labelled by the selected tab. One look: a single row under a rule, the selected tab tinted teal
 * with a teal underline (not colour alone: the 2 px bar and bold text also mark it). Many tabs scroll sideways and
 * the selected one is scrolled into view. Keep the selected tab in the URL in the app. Filters that only narrow a
 * list are FilterPills, not tabs.
 *
 * @example <Tabs label={t("title")} tabs={TABS.map((k) => ({ value: k, label: t(`tabs.${k}`) }))} value={tab} onValueChange={setTab}>{panel}</Tabs>
 */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onValueChange,
  children,
  className,
  panelClassName,
}: TabsProps<T>) {
  const id = useId();
  const panelId = `${id}-panel`;
  const tabId = (v: T) => `${id}-tab-${v}`;
  const refs = useRef(new Map<T, HTMLButtonElement>());

  const mounted = useRef(false);

  // Bring a newly selected tab into view in a scrolling strip (not on first render, so the page never jumps).
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const el = refs.current.get(value);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [value]);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const target =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    const next = tabs[target];
    if (!next) return;
    onValueChange(next.value);
    refs.current.get(next.value)?.focus();
  };

  return (
    <div className={className}>
      {/* pb-px: each tab has -mb-px so its underline covers this rule; with overflow-x-auto that 1 px overhang made the
          strip scroll vertically (a stray scrollbar on Payments and Reviews, QA issues 04 and 05). */}
      <div
        role="tablist"
        aria-label={label}
        className="flex gap-1 overflow-x-auto border-b border-border pb-px [scrollbar-width:thin]"
      >
        {tabs.map((tab, i) => {
          const selected = tab.value === value;
          return (
            <button
              key={tab.value}
              ref={(el) => {
                if (el) refs.current.set(tab.value, el);
                else refs.current.delete(tab.value);
              }}
              id={tabId(tab.value)}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={() => onValueChange(tab.value)}
              onKeyDown={(e) => move(e, i)}
              className={cn(
                "-mb-px inline-flex min-h-[max(2.75rem,var(--target-min,0px))] shrink-0 items-center rounded-t-md border-b-2 px-4 text-sm whitespace-nowrap",
                "transition-colors motion-reduce:transition-none",
                selected
                  ? "border-primary bg-primary/10 font-semibold text-foreground"
                  : "border-transparent font-medium text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        id={panelId}
        role="tabpanel"
        aria-labelledby={tabId(value)}
        tabIndex={0}
        className={cn("pt-4 focus-visible:outline-offset-4", panelClassName)}
      >
        {children}
      </div>
    </div>
  );
}
