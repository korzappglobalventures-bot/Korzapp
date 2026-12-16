"use server";

// Saves the channel order. The list is validated here and again by the database (one to three distinct channels); the client only gets stable codes.
import { refresh } from "next/cache";
import { callRpc, RpcError } from "../../lib/rpc";
import { CHANNELS, type PrefsState } from "./types";

export async function saveNotificationPrefs(_prev: PrefsState, fd: FormData): Promise<PrefsState> {
  const seq = Date.now();
  const list = fd.getAll("channel").filter((v): v is string => typeof v === "string");
  const valid =
    list.length >= 1 &&
    list.length <= CHANNELS.length &&
    new Set(list).size === list.length &&
    list.every((c) => (CHANNELS as readonly string[]).includes(c));
  if (!valid) return { status: "error", seq, code: "invalid_input" };
  try {
    await callRpc("set_my_notification_prefs", { p_channels: list });
    refresh();
    return { status: "ok", seq };
  } catch (e) {
    return { status: "error", seq, code: e instanceof RpcError ? e.code : "network" };
  }
}
