"use client";

import { useEffect } from "react";

/**
 * A product photo that fails to load (a missing file, a failed upload) must not show the browser's broken-image icon
 * and alt text under the wishlist heart (wave 1 T12). The photo frames already have the muted placeholder colour, so a
 * failed image is only made transparent (`data-broken`, globals.css); its alt text stays for screen readers. One
 * listener for the whole page (error events do not bubble, so it captures), plus a check of images that failed before
 * this ran. Renders nothing.
 */
export function BrokenImageGuard() {
  useEffect(() => {
    const mark = (el: EventTarget | null) => {
      if (el instanceof HTMLImageElement) el.dataset["broken"] = "";
    };
    const onError = (e: Event) => mark(e.target);
    document.addEventListener("error", onError, true);
    for (const img of Array.from(document.images)) {
      if (img.complete && img.naturalWidth === 0 && img.currentSrc) mark(img);
    }
    return () => document.removeEventListener("error", onError, true);
  }, []);
  return null;
}
