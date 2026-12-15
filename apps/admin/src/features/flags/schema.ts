import { z } from "zod";

/** api.flags_list (migration 0119). No staff id: the desk learns only whether the caller made the last change. */
export const flagSchema = z.object({
  key: z.string(),
  description: z.string(),
  kind: z.enum(["release", "kill_switch", "experiment"]),
  enabled: z.boolean(),
  version: z.number(),
  payload: z.object({ en: z.string().optional(), hi: z.string().optional() }).nullable(),
  updated_at: z.string().nullable(),
  changed_by_me: z.boolean(),
});
export type Flag = z.infer<typeof flagSchema>;

export const flagsListSchema = z.object({
  flags: z.array(flagSchema),
  seller_switches: z.object({ cod: z.number(), self_delivery: z.number() }),
});
export type FlagsList = z.infer<typeof flagsListSchema>;

export const SELLER_SWITCHES = ["cod", "self_delivery"] as const;
export type SellerSwitch = (typeof SELLER_SWITCHES)[number];

export const sellerSwitchListSchema = z.object({
  items: z.array(
    z.object({
      seller_id: z.string(),
      seller_name: z.string(),
      reason: z.string(),
      since: z.string(),
    }),
  ),
});
export type SellerSwitchList = z.infer<typeof sellerSwitchListSchema>;

export const historySchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      at: z.string(),
      reason: z.string().nullable(),
      before: z.record(z.string(), z.unknown()).nullable(),
      after: z.record(z.string(), z.unknown()).nullable(),
      by_me: z.boolean(),
    }),
  ),
  next_after: z.number().nullable(),
});
export type History = z.infer<typeof historySchema>;

/** The seller picker reuses api.admin_sellers_list (sellers.view). */
export const sellerPickSchema = z.object({
  items: z.array(
    z.object({ seller_id: z.string(), display_name: z.string(), city: z.string().nullable() }),
  ),
});
export type SellerPick = z.infer<typeof sellerPickSchema>;
