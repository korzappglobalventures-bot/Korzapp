"use client";

import { CloudUpload, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "../../lib/cn";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the browser says it is online; follows the `online` / `offline` events. True on the server. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

export interface SyncStripProps {
  /** Whether the device is online (use `useOnlineStatus()`). */
  online: boolean;
  /** True while the screen re-reads or sends (shows the syncing words and turns Sync now off). */
  syncing?: boolean | undefined;
  /** Proof events kept on the device and not yet sent; 0 or absent shows nothing about pending. */
  pendingCount?: number | undefined;
  /** Every word comes from the app. `pending` is already formatted for the count ("3 waiting to send"). */
  labels: {
    online: string;
    offline: string;
    syncing: string;
    pending?: string | undefined;
    syncNow?: string | undefined;
  };
  /** Re-read (and send what waits). Without it, no Sync now button is shown. */
  onSyncNow?: (() => void) | undefined;
  className?: string | undefined;
}

/**
 * The delivery-mode sync strip (docs/DESIGN.md 2.3 and 3.8, MISSING.md item 25): pinned at the top of the screen, an
 * icon plus words for Online, Offline, Syncing and "n waiting to send", and a Sync now button. A status region
 * (`role="status"`, polite), so a change is read out without taking focus. Pending work is never hidden: the count
 * shows whenever it is above zero, online or not. Never colour alone: every state has its icon and its words.
 */
export function SyncStrip({
  online,
  syncing = false,
  pendingCount = 0,
  labels,
  onSyncNow,
  className,
}: SyncStripProps) {
  const state = !online ? "offline" : syncing ? "syncing" : "online";
  const Icon = state === "offline" ? WifiOff : state === "syncing" ? RefreshCw : Wifi;
  return (
    <div
      data-sync-state={state}
      className={cn(
        "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b-2 px-4 py-2 text-base font-medium",
        state === "offline"
          ? "border-warning bg-warning/10 text-foreground"
          : "border-border bg-background text-foreground",
        className,
      )}
    >
      <p role="status" aria-live="polite" className="flex min-w-0 flex-1 items-center gap-2">
        <Icon
          aria-hidden="true"
          className={cn(
            "size-5 shrink-0",
            state === "offline" ? "text-warning" : state === "online" ? "text-success" : "",
          )}
        />
        <span>{labels[state]}</span>
        {pendingCount > 0 && labels.pending ? (
          <span className="inline-flex items-center gap-1">
            <CloudUpload aria-hidden="true" className="size-5 shrink-0" />
            {labels.pending}
          </span>
        ) : null}
      </p>
      {onSyncNow && labels.syncNow ? (
        <button
          type="button"
          onClick={onSyncNow}
          disabled={syncing || !online}
          className={cn(
            "inline-flex h-12 min-h-12 items-center gap-2 rounded-md border-2 border-border bg-card px-4",
            "text-base font-semibold text-foreground active:bg-muted",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            "disabled:cursor-not-allowed disabled:opacity-60",
          )}
        >
          <RefreshCw aria-hidden="true" className="size-5" />
          {labels.syncNow}
        </button>
      ) : null}
    </div>
  );
}
