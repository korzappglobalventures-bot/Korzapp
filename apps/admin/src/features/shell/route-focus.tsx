import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * After a navigation to another page, move keyboard and screen-reader focus to the main heading, so the new
 * screen is announced and the next Tab starts inside it instead of at the top of the old one (WCAG 2.4.3,
 * docs/DESIGN.md 6.4). Only a change of path counts: changing a filter in the address bar must not steal focus.
 * The first page load is left alone (the browser and the skip link handle it).
 */
export function RouteFocus() {
  const router = useRouter();
  useEffect(() => {
    return router.subscribe("onResolved", (event) => {
      if (!event.pathChanged || !event.fromLocation) return;
      // Wait one frame for the new route to draw its heading.
      requestAnimationFrame(() => {
        const main = document.getElementById("main-content");
        const target = main?.querySelector<HTMLElement>("h1") ?? main;
        if (!target) return;
        if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: false });
      });
    });
  }, [router]);
  return null;
}
