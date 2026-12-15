import { z } from "zod";

/** api.get_pickup_address and api.set_pickup_address (migration 0110). */
export const pickupAddressSchema = z.object({
  seller_id: z.string(),
  label: z.string().nullable(),
  address: z.record(z.string(), z.string()).nullable(),
  pincode: z.string().nullable(),
  version: z.number(),
  has_address: z.boolean(),
  can_edit: z.boolean(),
  updated_at: z.string().nullable(),
});

export type PickupAddress = z.infer<typeof pickupAddressSchema>;
