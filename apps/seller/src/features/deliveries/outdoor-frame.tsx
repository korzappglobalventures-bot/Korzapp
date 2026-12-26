import { SyncStrip, useOnlineStatus } from "@korza/ui";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

/** The query keys delivery mode reads; Sync now re-reads exactly these. */
const DELIVERY_KEYS = [["seller-orders"], ["seller-order"], ["fulfilment"]] as const;

/**
 * The frame of every delivery-mode screen (DESIGN 2.3): the outdoor theme (7:1 contrast, no thin grey text) and the
 * sync strip pinned at the top. There is no offline queue yet (the server has no proof-event endpoint), so nothing is
 * ever "waiting to send": while offline the strip says that codes are checked once the phone is back online.
 */
export function OutdoorFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("fulfilment");
  const online = useOnlineStatus();
  const qc = useQueryClient();
  const fetching =
    useIsFetching({
      predicate: (q) => DELIVERY_KEYS.some((k) => q.queryKey[0] === k[0]),
    }) > 0;
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="theme-outdoor min-h-full bg-background text-foreground outline-none"
    >
      <SyncStrip
        className="sticky top-0 z-10"
        online={online}
        syncing={fetching}
        labels={{
          online: t("mode.sync.online"),
          offline: t("mode.sync.offline"),
          syncing: t("mode.sync.syncing"),
          syncNow: t("mode.sync.now"),
        }}
        onSyncNow={() => {
          for (const k of DELIVERY_KEYS) void qc.invalidateQueries({ queryKey: [...k] });
        }}
      />
      <div className="mx-auto w-full max-w-2xl space-y-4 p-4">{children}</div>
    </main>
  );
}
