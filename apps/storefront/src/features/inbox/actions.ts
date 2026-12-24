"use server";

// Mark one line, or all lines, as read. The page re-reads after the call (refresh); the database only touches the caller's own rows.
import { refresh } from "next/cache";
import { callRpc } from "../../lib/rpc";
import { isUuid } from "./core";

export async function markInboxRead(fd: FormData): Promise<void> {
  const id = fd.get("id");
  if (!isUuid(id)) return;
  try {
    await callRpc("mark_inbox_read", { p_ids: [id] });
  } catch {
    // the page shows the line as it was; the person can try again
  }
  refresh();
}

export async function markAllInboxRead(): Promise<void> {
  try {
    await callRpc("mark_inbox_read", { p_ids: null });
  } catch {
    // as above
  }
  refresh();
}
