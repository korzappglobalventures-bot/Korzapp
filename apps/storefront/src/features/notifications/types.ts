// Shapes shared by the message-settings server code and its client panel ("use server" files may only export async functions).
export const CHANNELS = ["whatsapp", "sms", "email"] as const;
export type Channel = (typeof CHANNELS)[number];

export type PrefsView = {
  channels: Channel[];
  hasPhone: boolean;
  hasEmail: boolean;
  version: number;
};

export type PrefsState =
  | { status: "idle" }
  | { status: "ok"; seq: number }
  | { status: "error"; seq: number; code: string };
