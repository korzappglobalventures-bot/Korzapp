"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Closes the header's account menu (a native <details>) after a navigation, on Escape (focus goes back to its summary)
 * and on a click outside it. The layout stays mounted between pages, so without this the menu would stay open.
 */
export function MenuCloser() {
  const ref = useRef<HTMLSpanElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (details) details.open = false;
  }, [pathname]);
  useEffect(() => {
    const details = ref.current?.closest("details");
    if (!details) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && details.open) {
        details.open = false;
        details.querySelector("summary")?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (details.open && e.target instanceof Node && !details.contains(e.target)) {
        details.open = false;
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return <span ref={ref} hidden />;
}
