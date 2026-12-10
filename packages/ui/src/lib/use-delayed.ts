"use client";

import { useEffect, useState } from "react";

/** True only after `active` has stayed true for `ms`; avoids skeleton flicker on fast loads (DESIGN 3.3). */
export function useDelayed(active: boolean, ms = 300): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const id = window.setTimeout(() => setElapsed(true), ms);
    return () => {
      window.clearTimeout(id);
      setElapsed(false);
    };
  }, [active, ms]);
  return active && elapsed;
}
