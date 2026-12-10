import { useCallback, useEffect, useRef, useState } from "react";
import { Workbox } from "workbox-window";

/**
 * Registers the service worker (production builds only) and reports when a new version is
 * waiting. Nothing reloads by itself: `reload()` is called from the update banner.
 */
export function usePwaUpdate(): { updateReady: boolean; reload: () => void; dismiss: () => void } {
  const [updateReady, setUpdateReady] = useState(false);
  const workbox = useRef<Workbox | null>(null);

  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    const wb = new Workbox("/sw.js");
    workbox.current = wb;
    wb.addEventListener("waiting", () => setUpdateReady(true));
    // A failed registration leaves the app working online; there is nothing to tell the user.
    wb.register().catch(() => undefined);
  }, []);

  const reload = useCallback(() => {
    const wb = workbox.current;
    if (!wb) return;
    wb.addEventListener("controlling", () => window.location.reload());
    wb.messageSkipWaiting();
  }, []);

  const dismiss = useCallback(() => setUpdateReady(false), []);
  return { updateReady, reload, dismiss };
}
