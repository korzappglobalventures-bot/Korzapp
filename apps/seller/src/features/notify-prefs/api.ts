import { supabase } from "../../lib/supabase";
import { prefsSchema, type Channel, type Prefs } from "./schema";

export class PrefsApiError extends Error {}

export async function fetchPrefs(): Promise<Prefs> {
  const { data, error } = await supabase.schema("api").rpc("my_notification_prefs");
  if (error) throw new PrefsApiError(error.message);
  return prefsSchema.parse(data);
}

export async function savePrefs(channels: Channel[]): Promise<void> {
  const { error } = await supabase
    .schema("api")
    .rpc("set_my_notification_prefs", { p_channels: channels });
  if (error) throw new PrefsApiError(error.message);
}
