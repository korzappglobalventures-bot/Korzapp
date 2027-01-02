/**
 * Which cart control a submitted form belongs to. The cart page has ONE server action (useActionState), so `pending` is
 * shared by every control; the page remembers this key at submit time so only the pressed control shows its spinner.
 *   "clear"        the Clear cart button
 *   "line:<id>"    a quantity step or Remove on one line
 *   null           anything else (no spinner)
 */
export function pendingKey(form: FormData): string | null {
  const intent = form.get("intent");
  if (intent === "clear") return "clear";
  const item = form.get("item");
  if ((intent === "set" || intent === "remove") && typeof item === "string" && item !== "") {
    return `line:${item}`;
  }
  return null;
}

/** The key whose spinner should show now: none once the action has finished (success or error), so a failure never leaves a spinner. */
export function activeKey(pending: boolean, key: string | null): string | null {
  return pending ? key : null;
}
