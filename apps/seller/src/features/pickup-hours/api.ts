import { z } from "zod";
import { supabase } from "../../lib/supabase";

export class PickupHoursApiError extends Error {}

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export type Hours = Partial<Record<Day, string>>;
export const HOURS_MAX = 40;

const schema = z.object({ hours: z.record(z.string(), z.string()) });

/** Migration 0234: one short plain line per weekday; a day that was not set is simply missing. */
export async function fetchPickupHours(): Promise<Hours> {
  const { data, error } = await supabase.schema("api").rpc("seller_get_pickup_hours", {});
  if (error) throw new PickupHoursApiError(error.message);
  return schema.parse(data).hours as Hours;
}

export async function savePickupHours(a: { hours: Hours; idempotencyKey: string }): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_pickup_hours", {
    p_hours: a.hours,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new PickupHoursApiError(error.message);
}
