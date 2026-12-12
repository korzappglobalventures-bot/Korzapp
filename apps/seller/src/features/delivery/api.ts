import { supabase } from "../../lib/supabase";
import { deliverySettingsSchema, type DeliverySettings, type SettingsPatch } from "./schema";

export class DeliveryApiError extends Error {}

export async function fetchDeliverySettings(): Promise<DeliverySettings> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_delivery_settings", { p_seller_id: null });
  if (error) throw new DeliveryApiError(error.message);
  return deliverySettingsSchema.parse(data);
}

/** Migration 0061. Waits for the server; the saved state is shown only after it answers. */
export async function saveDeliverySettings(args: {
  sellerId: string;
  expectedVersion: number;
  patch: SettingsPatch;
  idempotencyKey: string;
}): Promise<DeliverySettings> {
  const { data, error } = await supabase.schema("api").rpc("set_delivery_settings", {
    p_seller_id: args.sellerId,
    p_expected_version: args.expectedVersion,
    p_patch: args.patch,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new DeliveryApiError(error.message);
  return deliverySettingsSchema.parse(data);
}
