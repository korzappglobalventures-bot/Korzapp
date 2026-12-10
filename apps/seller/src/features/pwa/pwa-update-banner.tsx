import { UpdateBanner } from "./update-banner";
import { usePwaUpdate } from "./use-pwa-update";

/** Mounted once in main.tsx, so it shows on every screen including sign-in. */
export function PwaUpdateBanner() {
  const { updateReady, reload, dismiss } = usePwaUpdate();
  return updateReady ? <UpdateBanner onReload={reload} onLater={dismiss} /> : null;
}
