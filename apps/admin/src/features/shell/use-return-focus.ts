import { useRef } from "react";

/**
 * Focus return for a dialog opened from state (no DialogTrigger): Radix returns focus only to its own trigger, so a
 * controlled dialog left focus on <body> when it closed (wave 2, class A 22). Spread onto DialogContent: it notes the
 * element that had focus when the dialog opened and puts focus back on it when the dialog closes, if it still exists.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    },
    onCloseAutoFocus: (event: Event) => {
      const el = opener.current;
      opener.current = null;
      if (el?.isConnected) {
        event.preventDefault();
        el.focus();
      }
    },
  };
}
