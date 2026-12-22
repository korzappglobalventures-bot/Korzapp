import { useEffect, useRef, type RefObject } from "react";

/**
 * Focus management for an inline form that replaces the button that opened it (Add variant, Edit, Add a
 * field). The opening button unmounts on click, so without this focus falls to <body> and a keyboard or
 * screen reader user is thrown to the top of the page (WCAG 2.4.3 Focus Order).
 *
 * `useFocusFirstField`: on mount, focus the form's first field (the browser scrolls it into view, honouring
 * the html scroll-padding that clears the sticky header).
 */
export function useFocusFirstField(formRef: RefObject<HTMLFormElement | null>) {
  useEffect(() => {
    formRef.current
      ?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea")
      ?.focus();
  }, [formRef]);
}

/**
 * `useReturnFocus`: when the form closes (`editing` goes back to null), focus the button that opened it
 * again. Openers carry `data-opener={key}`; call `opened(key)` when one is pressed.
 */
export function useReturnFocus(editing: string | null) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (editing !== null || last.current === null) return;
    const key = last.current;
    last.current = null;
    [...document.querySelectorAll<HTMLElement>("[data-opener]")]
      .find((el) => el.dataset.opener === key)
      ?.focus();
  }, [editing]);
  return (key: string) => {
    last.current = key;
  };
}
