import { supabase } from "../../lib/supabase";
import { deliverySettingsSchema, type DeliverySettings, type SettingsPatch } from "./schema";

/** Migration 0082: one pincode zone for the seller's own delivery. */
export async function upsertZone(args: {
  sellerId: string;
  zoneId: string | null;
  name: string;
  pincodes: string[];
  feePaise: number | null;
  active: boolean;
  idempotencyKey: string;
}): Promise<DeliverySettings> {
  const { data, error } = await supabase.schema("api").rpc("upsert_self_delivery_zone", {
    p_seller_id: args.sellerId,
    p_zone_id: args.zoneId,
    p_name: args.name,
    p_pincodes: args.pincodes,
    p_fee_paise: args.feePaise,
    p_active: args.active,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new DeliveryApiError(error.message);
  return deliverySettingsSchema.parse(data);
}

export async function deleteZone(args: {
  sellerId: string;
  zoneId: string;
  idempotencyKey: string;
}): Promise<DeliverySettings> {
  const { data, error } = await supabase.schema("api").rpc("delete_self_delivery_zone", {
    p_seller_id: args.sellerId,
    p_zone_id: args.zoneId,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new DeliveryApiError(error.message);
  return deliverySettingsSchema.parse(data);
}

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
