import { z } from "zod";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

export const slotSchema = z.object({ label: z.string(), from: z.string(), to: z.string() });
export const zoneSchema = z.object({
  id: z.string(),
  name: z.string(),
  pincodes: z.array(z.string()),
  fee_paise: z.number().nullable(),
  active: z.boolean(),
});
export type Slot = z.infer<typeof slotSchema>;
export type Zone = z.infer<typeof zoneSchema>;

/** api.get_delivery_settings and api.set_delivery_settings (migrations 0061, 0082). */
export const deliverySettingsSchema = z.object({
  seller_id: z.string(),
  self_enabled: z.boolean(),
  pickup_enabled: z.boolean(),
  self_fee_paise: z.number().nullable(),
  self_free_above_paise: z.number().nullable(),
  pickup_hours: z
    .record(z.string(), z.object({ open: z.string(), close: z.string() }).nullable())
    .nullable(),
  self_fee_cap_paise: z.number().nullable(),
  zone_count: z.number(),
  cutoff_time: z.string().nullable().default(null),
  slots: z.array(slotSchema).nullable().default(null),
  zones: z.array(zoneSchema).default([]),
  /** True while the client has not set a fee cap (no config row): any fee is accepted. [TBD] */
  fee_cap_is_tbd: z.boolean().default(true),
  has_pickup_address: z.boolean(),
  version: z.number(),
  can_edit: z.boolean(),
});

export type DeliverySettings = z.infer<typeof deliverySettingsSchema>;
export type PickupHours = Partial<Record<Day, { open: string; close: string } | null>>;
export interface SettingsPatch {
  self_enabled?: boolean;
  pickup_enabled?: boolean;
  self_fee_paise?: number | null;
  self_free_above_paise?: number | null;
  pickup_hours?: PickupHours | null;
  cutoff_time?: string | null;
  slots?: Slot[] | null;
}
