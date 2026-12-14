"use client";

import { useEffect } from "react";
import { recordProductView } from "./actions";

/**
 * Records that the signed-in customer looked at this product. Renders nothing. It waits for the browser to be idle (or 1.5 s)
 * so it never competes with the first paint or with a click on the wishlist heart: Next runs one client's Server Actions
 * one after another, so a late history write must not queue in front of a user action.
 */
export function RecordProductView({ productId }: { productId: string }) {
  useEffect(() => {
    const run = () => {
      void recordProductView(productId).catch(() => {});
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 1500);
    return () => window.clearTimeout(id);
  }, [productId]);
  return null;
}
