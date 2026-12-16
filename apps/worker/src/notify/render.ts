// Template rendering (docs/DBSCHEMA.md 22.1). Values never reach a message unescaped:
//   * ONE pass over the template, so a value that contains "{{x}}" is not expanded again;
//   * control characters and line breaks become one space, runs of spaces collapse, the value is cut to MAX_VALUE characters;
//   * a link in a value ("http://", "https://", "www.") becomes "[link]", so free text cannot put a phishing URL into an SMS;
//   * a brace pair left in a value is broken so the message can never contain a live placeholder.
// A declared variable with no value is an error (the message is NOT sent with a hole in it); an extra value is ignored.
const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,30})\}\}/g;
const MAX_VALUE = 60;
const MAX_TEXT = 1000;

export class RenderError extends Error {
  constructor(
    readonly code: "template_vars_missing" | "template_too_long",
    message: string,
  ) {
    super(message);
  }
}

export function sanitizeValue(raw: unknown): string {
  let v =
    typeof raw === "number" && Number.isFinite(raw)
      ? String(raw)
      : typeof raw === "string"
        ? raw
        : "";
  // The control characters are the point: they are removed from user text before it reaches a message.
  // eslint-disable-next-line no-control-regex
  v = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ");
  v = v.replace(/(?:https?:\/\/|www\.)\S*/gi, "[link]");
  v = v.replace(/\{\{/g, "{ {").replace(/\}\}/g, "} }");
  v = v.replace(/\s+/g, " ").trim();
  return v.length > MAX_VALUE ? `${v.slice(0, MAX_VALUE - 1)}…` : v;
}

export function renderTemplate(
  body: string,
  variables: readonly string[],
  vars: Record<string, unknown>,
): string {
  const missing = variables.filter((name) => sanitizeValue(vars[name]) === "");
  if (missing.length > 0)
    throw new RenderError("template_vars_missing", `missing: ${missing.join(",")}`);
  const out = body.replace(PLACEHOLDER, (_m, name: string) => sanitizeValue(vars[name]));
  if (out.length > MAX_TEXT) throw new RenderError("template_too_long", "rendered text too long");
  return out;
}
