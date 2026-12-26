import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

/**
 * A list whose detail opens on its own route (a sheet over the list) remembers the row link that opened it; when the
 * person comes back to the list, focus returns to that link instead of the page heading (WCAG 2.4.3; wave 2, class A
 * 22). `selector` must match the row's link, e.g. `a[data-grievance-id="..."]`.
 */
let returnTo: { path: string; selector: string } | null = null;
export function rememberOpener(listPath: string, selector: string): void {
  returnTo = { path: listPath, selector };
}

/** The visible element for a selector (a list draws a table and phone cards; only one of them is shown). */
function visible(selector: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    if (el.offsetParent !== null) return el;
  }
  return null;
}

/**
 * After a navigation to another page, move keyboard and screen-reader focus to the main heading, so the new
 * screen is announced and the next Tab starts inside it instead of at the top of the old one (WCAG 2.4.3,
 * docs/DESIGN.md 6.4). Only a change of path counts: changing a filter in the address bar must not steal focus.
 * The first page load is left alone (the browser and the skip link handle it). Coming back to a list from a detail
 * opened on it, focus goes back to the row that opened it (rememberOpener).
 */
export function RouteFocus() {
  const router = useRouter();
  useEffect(() => {
    return router.subscribe("onResolved", (event) => {
      if (!event.pathChanged || !event.fromLocation) return;
      const back = returnTo?.path === event.toLocation.pathname ? returnTo : null;
      if (back) returnTo = null;
      const toHeading = () => {
        const main = document.getElementById("main-content");
        const target = main?.querySelector<HTMLElement>("h1") ?? main;
        if (!target) return;
        if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
        target.focus({ preventScroll: false });
      };
      if (!back) {
        // Wait one frame for the new route to draw its heading.
        requestAnimationFrame(toHeading);
        return;
      }
      // The list may still be drawing its rows: try for about a second, then fall back to the heading.
      let frames = 0;
      const tryRow = () => {
        const row = visible(back.selector);
        if (row) row.focus();
        else if (++frames < 60) requestAnimationFrame(tryRow);
        else toHeading();
      };
      requestAnimationFrame(tryRow);
    });
  }, [router]);
  return null;
}
