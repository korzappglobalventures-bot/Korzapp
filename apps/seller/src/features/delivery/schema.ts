import { z } from "zod";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

/** api.get_delivery_settings and api.set_delivery_settings (migration 0061). */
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
}
