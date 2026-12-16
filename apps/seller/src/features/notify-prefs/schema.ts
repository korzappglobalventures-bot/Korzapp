import { z } from "zod";

export const CHANNELS = ["whatsapp", "sms", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

/** `my_notification_prefs`: the person's channel order and whether a phone and an email exist. Never the values themselves. */
export const prefsSchema = z.object({
  channels: z
    .array(z.string())
    .transform((a) => a.filter((c): c is Channel => (CHANNELS as readonly string[]).includes(c))),
  has_phone: z.boolean(),
  has_email: z.boolean(),
  version: z.number().int(),
});
export type Prefs = z.infer<typeof prefsSchema>;

export type Row = { channel: Channel; on: boolean };

/** The saved order first (ticked), then the unused channels (unticked). */
export function initialRows(p: Prefs): Row[] {
  return [
    ...p.channels.map((channel) => ({ channel, on: true })),
    ...CHANNELS.filter((c) => !p.channels.includes(c)).map((channel) => ({ channel, on: false })),
  ];
}

export function errorKey(message: string): "atLeastOne" | "network" | "generic" {
  if (message.includes("invalid_input")) return "atLeastOne";
  if (/fetch|network|failed to/i.test(message)) return "network";
  return "generic";
}
