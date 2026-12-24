// Focus where the problem is (docs/DESIGN.md 3.6: "focus the first invalid field on submit", wave 1 T1).

const CONTROLS = "input, select, textarea, button, [role='radio'], [role='checkbox'], [tabindex]";

function isInvalid(el: HTMLElement): boolean {
  if (el.hidden || el.closest("[hidden]")) return false; // e.g. FileInput's native input; its button carries data-invalid
  if (el.getAttribute("aria-invalid") === "true" || el.getAttribute("data-invalid") === "true") {
    return true;
  }
  const v = (el as HTMLInputElement).validity as ValidityState | undefined;
  return !!v && !v.valid && !(el as HTMLInputElement).disabled;
}

/**
 * Focuses and scrolls to the first invalid control of a form, in document order: one marked `aria-invalid="true"`
 * (the shared Field sets it from its `error`; FileInput's button carries `data-invalid`) or one failing the browser's own constraints. A fieldset or group
 * marked invalid sends focus to its first control. Scrolling centres the control, which keeps it clear of sticky
 * headers and bottom bars (their `scroll-padding` still applies to later keyboard moves). Call it after the error
 * state has rendered, e.g. in a `useEffect` or after `flushSync`.
 *
 * @returns the element that got focus, or null when nothing is invalid.
 * @example if (!ok) requestAnimationFrame(() => focusFirstInvalid(formRef.current!))
 */
export function focusFirstInvalid(form: HTMLFormElement | HTMLElement | null): HTMLElement | null {
  if (!form) return null;
  const candidates = Array.from(
    form.querySelectorAll<HTMLElement>(`${CONTROLS}, [aria-invalid='true'], [data-invalid='true']`),
  );
  const first = candidates.find(isInvalid);
  if (!first) return null;
  const target = first.matches(CONTROLS)
    ? first
    : (first.querySelector<HTMLElement>(CONTROLS) ?? first);
  if (!target.matches(CONTROLS) && !target.hasAttribute("tabindex"))
    target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  const reduce =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }
  return target;
}
