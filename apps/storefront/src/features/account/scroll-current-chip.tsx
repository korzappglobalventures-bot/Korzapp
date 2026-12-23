"use client";

import { useEffect, useRef } from "react";

/**
 * Scrolls the account chip row sideways so the current chip is in view on a phone (it used to start at Profile and
 * hide the current section off screen). Only the row scrolls, never the page; renders nothing.
 */
export function ScrollCurrentChip() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = ref.current?.parentElement?.querySelector<HTMLElement>("[data-account-chips]");
    const chip = row?.querySelector<HTMLElement>("[aria-current='page']");
    if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
    const target = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
    row.scrollLeft = Math.max(0, target);
  }, []);
  return <span ref={ref} hidden />;
}
