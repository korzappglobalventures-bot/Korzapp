"use server";

// Mark all lines as read (one line is marked by the open route when it is followed). The page re-reads after the call (refresh); the database only touches the caller's own rows.
import { refresh } from "next/cache";
import { callRpc } from "../../lib/rpc";

export async function markAllInboxRead(): Promise<void> {
  try {
    await callRpc("mark_inbox_read", { p_ids: null });
  } catch {
    // as above
  }
  refresh();
}
