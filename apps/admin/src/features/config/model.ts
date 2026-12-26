import type { KeyInfo } from "./schema";

export const REASON_MIN = 10;
export const REASON_MAX = 500;

/** The key's map entry: an exact key, or a prefix key (`notify.provider.sms`). Mirrors platform.config_key_info. */
export function infoFor(keys: KeyInfo[], key: string): KeyInfo | null {
  const k = key.trim();
  if (!k) return null;
  const exact = keys.find((i) => !i.is_prefix && i.key === k);
  if (exact) return exact;
  return (
    keys.find(
      (i) => i.is_prefix && k.startsWith(i.key) && /^[a-z0-9_]{1,60}$/.test(k.slice(i.key.length)),
    ) ?? null
  );
}

export type ParsedValue =
  | { ok: true; value: unknown }
  | { ok: false; error: "empty" | "number" | "choice" | "text" | "list" };

/** Turns what was typed into the JSON value, with the same technical checks the server makes. The server decides in the end. */
export function parseValue(info: KeyInfo, raw: string): ParsedValue {
  const text = raw.trim();
  if (text === "") return { ok: false, error: "empty" };
  switch (info.kind) {
    case "number": {
      if (!/^[0-9]{1,12}$/.test(text)) return { ok: false, error: "number" };
      const n = Number(text);
      const cap = info.value_type === "bps" ? 10000 : info.value_type === "paise" ? 1e11 : 1e9;
      return n > cap ? { ok: false, error: "number" } : { ok: true, value: n };
    }
    case "boolean":
      return text === "true" || text === "false"
        ? { ok: true, value: text === "true" }
        : { ok: false, error: "choice" };
    case "text":
      if (text.length > 200) return { ok: false, error: "text" };
      if (info.allowed && !info.allowed.includes(text)) return { ok: false, error: "choice" };
      return { ok: true, value: text };
    case "list": {
      const items = raw
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      return items.length === 0 || items.length > 200 || items.some((s) => s.length > 100)
        ? { ok: false, error: "list" }
        : { ok: true, value: items };
    }
  }
}

/** A value as plain text for a table cell: no JSON quotes around words. */
export function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v) && v.every((x) => typeof x === "string")) return v.join(", ");
  return JSON.stringify(v);
}

/** The server's machine code to a message key under adminWave3Ops.config.errors. Raw server text is never shown. */
export function mapConfigError(error: unknown): string {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "unknown_key":
      return "unknownKey";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "maker_checker":
      return "makerChecker";
    case "already_pending":
      return "alreadyPending";
    case "same_value":
      return "sameValue";
    case "nothing_to_end":
      return "nothingToEnd";
    case "stale":
      return "stale";
    case "conflict":
      return "conflict";
    default:
      return m === "" || /fetch|network|failed/i.test(m) ? "network" : "unknown";
  }
}
