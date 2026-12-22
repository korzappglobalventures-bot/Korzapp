"use client";

import { Button } from "@korza/ui";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { DISMISS_KEY, isDismissed, isIos, isQuietPath } from "./install-policy";

// The event Chromium fires when the site is installable. Not in lib.dom.
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

/**
 * "Add to home screen" banner. Chromium: uses the browser's own install prompt on tap. iOS Safari
 * has no such API, so it shows the Share, Add to Home Screen steps instead. Hidden when already
 * installed, on cart, checkout, order and payment pages, and for 30 days after "Not now".
 */
// Browser facts, read once per render with no subscription (they do not change while the page is
// open). "ssr" keeps the server and first client render identical, so nothing flashes or mismatches.
type Env = "ssr" | "hidden" | "ios" | "other";
const noSubscribe = () => () => undefined;
function readEnv(): Env {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (standalone) return "hidden";
  return isIos(navigator.userAgent) ? "ios" : "other";
}

/** The banner's words (`pwa` messages), picked on the server by the locale layout: a client
 *  translator here put next-intl's message parser into every page's first load. */
export type InstallStrings = {
  installTitle: string;
  installBody: string;
  iosHint: string;
  install: string;
  notNow: string;
};

export function InstallBanner({ strings }: { strings: InstallStrings }) {
  const t = (key: keyof InstallStrings) => strings[key];
  const pathname = usePathname();
  const env = useSyncExternalStore<Env>(noSubscribe, readEnv, () => "ssr");
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  // `closed` starts true so nothing shows (and no clock is read) while the page prerenders or
  // hydrates; one frame after mount it opens unless the customer dismissed the banner in the last
  // 30 days.
  const [closed, setClosed] = useState(true);

  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      setClosed(isDismissed(localStorage.getItem(DISMISS_KEY), Date.now())),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (env === "hidden" || env === "ssr") return;
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setClosed(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [env]);

  if (env === "ssr" || env === "hidden" || closed || isQuietPath(pathname)) return null;
  if (!prompt && env !== "ios") return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setClosed(true);
  };
  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    setPrompt(null);
    dismiss();
  };

  return (
    <div
      role="region"
      aria-label={t("installTitle")}
      className="fixed inset-x-3 bottom-4 z-50 mx-auto flex max-w-md flex-col gap-3 rounded-lg border border-border bg-card p-3 shadow-lg"
    >
      <div>
        <p className="font-medium">{t("installTitle")}</p>
        <p className="text-sm text-muted-foreground">{prompt ? t("installBody") : t("iosHint")}</p>
      </div>
      <div className="flex gap-3">
        {prompt ? (
          <Button type="button" size="lg" onClick={() => void install()}>
            {t("install")}
          </Button>
        ) : null}
        <Button type="button" size="lg" variant="ghost" onClick={dismiss}>
          {t("notNow")}
        </Button>
      </div>
    </div>
  );
}
