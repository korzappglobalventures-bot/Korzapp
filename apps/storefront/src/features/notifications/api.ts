import "server-only";
import { arr, bool, callRpc, num, rec, str } from "../../lib/rpc";
import { CHANNELS, type Channel, type PrefsView } from "./types";

// The signed-in person's message settings. The identity comes from the token; the response holds no phone and no email (only whether they exist).
export async function getMyNotificationPrefs(): Promise<PrefsView> {
  const o = rec(await callRpc("my_notification_prefs"), "notification prefs");
  const channels = arr(o["channels"], "channels")
    .map((c) => str(c, "channel"))
    .filter((c): c is Channel => (CHANNELS as readonly string[]).includes(c));
  return {
    channels,
    hasPhone: bool(o["has_phone"], "has_phone"),
    hasEmail: bool(o["has_email"], "has_email"),
    version: num(o["version"], "version"),
  };
}
