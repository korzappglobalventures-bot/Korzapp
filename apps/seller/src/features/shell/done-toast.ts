import { useToast, type ToastApi } from "@korza/ui";
import { useCallback } from "react";
import { useTranslations } from "use-intl";

const noToast: ToastApi = { toast: () => 0, dismiss: () => {} };

/** The app's toast, or a silent stand-in when a component is rendered alone in a unit test without the root's ToastProvider. */
function useSafeToast(): ToastApi {
  try {
    return useToast();
  } catch {
    return noToast;
  }
}

/**
 * A short success confirmation after a write (DESIGN 3.4): `done("coupons.saved")` shows the sentence `sellerToasts.coupons.saved`.
 * The inline message next to the button stays the primary feedback for an error; this is the "it worked" line on a long page or after a panel
 * closed. Words are in the `sellerToasts` catalogue (en and hi), never built from fragments.
 */
export function useDoneToast() {
  const t = useTranslations("sellerToasts");
  const { toast } = useSafeToast();
  return useCallback(
    (key: string, values?: Record<string, string | number>) => {
      toast({ message: t(key as never, values as never), tone: "success" });
    },
    [t, toast],
  );
}
