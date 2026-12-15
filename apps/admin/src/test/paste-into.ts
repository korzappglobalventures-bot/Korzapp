import type { UserEvent } from "@testing-library/user-event";

/**
 * Puts a long text into a field with one input event instead of one event (and one re-render of the whole
 * router and shell) per character. `user.type` of a 75-character reason cost about 1 s on an idle machine and
 * over 5 s under load, which hit the test timeout. Use it for text longer than a few characters; keep
 * `user.type` where the per-key behaviour is the thing under test.
 */
export async function pasteInto(
  user: UserEvent,
  element: HTMLElement,
  text: string,
): Promise<void> {
  await user.click(element);
  await user.paste(text);
}
