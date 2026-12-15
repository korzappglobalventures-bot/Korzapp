import { supabase } from "../../lib/supabase";
import { pickupAddressSchema, type PickupAddress } from "./schema";

export class PickupAddressApiError extends Error {}

export async function fetchPickupAddress(): Promise<PickupAddress> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("get_pickup_address", { p_seller_id: null });
  if (error) throw new PickupAddressApiError(error.message);
  return pickupAddressSchema.parse(data);
}

/** Migration 0110. Waits for the server; the saved state is shown only after it answers. */
export async function savePickupAddress(args: {
  sellerId: string;
  expectedVersion: number;
  label: string;
  address: Record<string, string>;
  pincode: string;
  idempotencyKey: string;
}): Promise<PickupAddress> {
  const { data, error } = await supabase.schema("api").rpc("set_pickup_address", {
    p_seller_id: args.sellerId,
    p_expected_version: args.expectedVersion,
    p_label: args.label,
    p_address: args.address,
    p_pincode: args.pincode,
    p_idempotency_key: args.idempotencyKey,
  });
  if (error) throw new PickupAddressApiError(error.message);
  return pickupAddressSchema.parse(data);
}
