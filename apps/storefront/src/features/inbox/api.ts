import "server-only";
import { arr, bool, callRpc, num, rec, str } from "../../lib/rpc";
import { isUuid } from "./core";
import {
  INBOX_KINDS,
  type InboxCursor,
  type InboxEntity,
  type InboxItem,
  type InboxKind,
  type InboxPage,
} from "./types";

const ENTITIES: readonly string[] = ["order", "return", "ticket"];

function params(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (typeof x === "string") out[k] = x.slice(0, 200);
    else if (typeof x === "number") out[k] = String(x);
  }
  return out;
}

/** One page of the signed-in customer's inbox (api.my_inbox): newest first, 20 a page, a cursor for the next. */
export async function getInbox(after: InboxCursor | null, unreadOnly: boolean): Promise<InboxPage> {
  const o = rec(
    await callRpc("my_inbox", { p_limit: 20, p_after: after, p_unread_only: unreadOnly }),
    "inbox",
  );
  const items: InboxItem[] = [];
  for (const raw of arr(o["items"], "inbox items")) {
    const r = rec(raw, "inbox item");
    const kind = str(r["kind"], "kind");
    const entityType = str(r["entity_type"], "entity_type");
    const entityId = str(r["entity_id"], "entity_id");
    // an unknown kind (a newer database) is skipped, never shown as a broken line
    if (!(INBOX_KINDS as readonly string[]).includes(kind) || !ENTITIES.includes(entityType))
      continue;
    if (!isUuid(entityId)) continue;
    items.push({
      id: str(r["id"], "id"),
      kind: kind as InboxKind,
      entityType: entityType as InboxEntity,
      entityId,
      params: params(r["params"]),
      createdAt: str(r["created_at"], "created_at"),
      read: bool(r["read"], "read"),
    });
  }
  const nx = o["next"];
  let next: InboxCursor | null = null;
  if (nx !== null && nx !== undefined) {
    const n = rec(nx, "cursor");
    next = { created_at: str(n["created_at"], "created_at"), id: str(n["id"], "id") };
  }
  return { items, next, unreadCount: num(o["unread_count"], "unread_count") };
}

/** The badge number for the header. Never throws: a failed read shows no badge. */
export async function getInboxUnread(): Promise<number> {
  try {
    const v = await callRpc("my_inbox_unread");
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  } catch {
    return 0;
  }
}
