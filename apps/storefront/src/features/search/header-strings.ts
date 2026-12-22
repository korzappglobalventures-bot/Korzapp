// The words of the header search box and "Deliver to" control, picked on the server by the shop
// layout (header-strings-server.ts) and passed as plain strings. Both controls are client components
// on every shop page; translating there put both whole `search` files (en and hi), next-intl's
// translator and its ICU parser into every first load. This file must stay free of next-intl.

export const HEADER_KEYS = [
  "box.label",
  "box.placeholder",
  "box.submit",
  "box.suggestionsLabel",
  "box.kind.query",
  "box.kind.category",
  "box.kind.product",
  "header.add",
  "header.deliverTo",
  "header.close",
  "pincode.label",
  "pincode.placeholder",
  "pincode.submit",
  "pincode.remove",
  "pincode.invalid",
  "pincode.current",
  "pincode.hint",
] as const;

/** The most suggestions the box shows (search-box.tsx); the count announcement is formatted for 0 to this. */
export const MAX_SUGGESTIONS = 8;

export type HeaderKey = (typeof HEADER_KEYS)[number];

export type HeaderStrings = {
  /** Each key's text; `{pincode}` is left in place and filled by headerT. */
  messages: Record<HeaderKey, string>;
  /** "box.suggestionsCount" already formatted (ICU plural) for each count, index = count. */
  suggestionsCount: string[];
};

/** A `t` with the same call shape the components used: t(key) or t(key, { pincode } | { count }). */
export function headerT(strings: HeaderStrings) {
  return (key: HeaderKey | "box.suggestionsCount", values?: Record<string, string | number>) => {
    if (key === "box.suggestionsCount") {
      const count = Number(values?.["count"] ?? 0);
      return strings.suggestionsCount[count] ?? strings.suggestionsCount.at(-1) ?? "";
    }
    let text = strings.messages[key];
    for (const [name, value] of Object.entries(values ?? {})) {
      text = text.split(`{${name}}`).join(String(value));
    }
    return text;
  };
}
