"use client";

import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { cn } from "../../lib/cn";

export type ToastTone = "success" | "error" | "info";

export interface ToastOptions {
  /** Already translated, one short sentence. */
  message: ReactNode;
  tone?: ToastTone;
  /** One action such as Undo. Clicking it runs `onClick` and closes the toast. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds before it closes; default from the provider (5000). Paused while pointed at or focused. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

export interface ToastApi {
  /** Shows a toast and returns its id. */
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

/**
 * Short confirmations after an action (docs/DESIGN.md 3.4). Use from a component under ToastProvider.
 * Throws outside a provider, so a missing provider is found in development, not by a silent no-op.
 *
 * @example const { toast } = useToast(); toast({ message: "Product archived", action: { label: "Undo", onClick: restore } })
 */
export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

const toneIcon = { success: CheckCircle2, error: AlertCircle, info: Info } as const;
const toneIconClass = {
  success: "text-success",
  error: "text-destructive",
  info: "text-info",
} as const;

/**
 * Holds the toast region once per app (z-index 60, DESIGN 1.7). The region is a polite live region that is always
 * in the page, so a new toast is announced; toasts never take focus. They close after `duration` (default 5 s,
 * DESIGN 3.4: 3 to 5 s), pause while pointed at or focused, sit above the seller and admin bottom bar on phones,
 * and do not animate under reduced motion. Words come from the app: `regionLabel` ("Notifications") and
 * `dismissLabel` ("Dismiss").
 *
 * @example <ToastProvider regionLabel={t("toast.region")} dismissLabel={t("toast.dismiss")}><App /></ToastProvider>
 */
export function ToastProvider({
  children,
  regionLabel,
  dismissLabel,
  duration = 5000,
  max = 3,
  className,
}: {
  children: ReactNode;
  regionLabel: string;
  dismissLabel: string;
  duration?: number;
  /** Most toasts on screen at once; the oldest closes first. */
  max?: number;
  /** Classes for the region, e.g. to lift it above a storefront buy bar. */
  className?: string;
}) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = next.current++;
      setItems((list) => [...list, { ...options, id }].slice(-max));
      return id;
    },
    [max],
  );

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <section
        aria-label={regionLabel}
        className={cn(
          "pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4",
          "bottom-[calc(5rem+env(safe-area-inset-bottom))] md:right-6 md:bottom-6 md:left-auto md:items-end",
          className,
        )}
        data-print="hide"
      >
        <div
          role="status"
          aria-live="polite"
          aria-relevant="additions text"
          className="flex w-full flex-col items-center gap-2 md:items-end"
        >
          {items.map((item) => (
            <ToastCard
              key={item.id}
              item={item}
              duration={item.duration ?? duration}
              dismissLabel={dismissLabel}
              onDismiss={() => dismiss(item.id)}
            />
          ))}
        </div>
      </section>
    </ToastContext.Provider>
  );
}

function ToastCard({
  item,
  duration,
  dismissLabel,
  onDismiss,
}: {
  item: ToastItem;
  duration: number;
  dismissLabel: string;
  onDismiss: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const tone = item.tone ?? "success";
  const Icon = toneIcon[tone];

  useEffect(() => {
    if (paused || duration <= 0) return;
    const timer = setTimeout(onDismiss, duration);
    return () => clearTimeout(timer);
  }, [paused, duration, onDismiss]);

  return (
    <div
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border border-border bg-card p-3 text-sm text-card-foreground shadow-lg",
        "animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none",
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-5 shrink-0", toneIconClass[tone])} />
      <div className="min-w-0 flex-1 py-0.5">{item.message}</div>
      {item.action ? (
        <button
          type="button"
          onClick={() => {
            item.action?.onClick();
            onDismiss();
          }}
          className="-my-1 inline-flex min-h-[max(2.75rem,var(--target-min,0px))] shrink-0 items-center rounded-md px-2 font-medium text-primary hover:bg-accent"
        >
          {item.action.label}
        </button>
      ) : null}
      <button
        type="button"
        aria-label={dismissLabel}
        onClick={onDismiss}
        className="-my-1 -mr-1 inline-flex size-[max(2.75rem,var(--target-min,0px))] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}
