import { z } from "zod";
import { supabase } from "../../lib/supabase";

// Rider delivery desk (migration 0182): provider health, the booking list and a rebook action. Staff only (delivery.exceptions, AAL2).
const overviewSchema = z.object({
  on: z.boolean(),
  enabled_row: z.boolean().nullish(),
  kill_switch: z.boolean(),
  fee_model_ok: z.boolean(),
  accounts: z.array(
    z.object({
      id: z.string(),
      provider: z.string(),
      status: z.string(),
      priority: z.number(),
      api_version: z.string().nullish(),
      secret_name: z.string().nullish(),
    }),
  ),
  bookings_24h: z.record(z.string(), z.number()),
  quotes_1h: z.object({ serviceable: z.number(), unserviceable: z.number() }),
  unavailable_shipments: z.number(),
  config: z.record(z.string(), z.unknown()),
});
export type RiderOverview = z.infer<typeof overviewSchema>;

const readinessSchema = z.object({
  ready: z.boolean(),
  offered_now: z.boolean(),
  checks: z.array(
    z.object({
      key: z.string(),
      level: z.enum(["required", "advice", "manual"]),
      ok: z.boolean().nullish(),
      count: z.number().nullish(),
    }),
  ),
});
export type RiderReadiness = z.infer<typeof readinessSchema>;

const bookingSchema = z.object({
  booking_id: z.string(),
  shipment_id: z.string(),
  order_no: z.string(),
  seller_name: z.string(),
  provider: z.string(),
  attempt: z.number(),
  status: z.string(),
  failure_code: z.string().nullish(),
  fare_paise: z.number().nullish(),
  final_fare_paise: z.number().nullish(),
  cancelled_by: z.string().nullish(),
  created_at: z.string(),
  shipment_status: z.string(),
});
export type RiderBookingRow = z.infer<typeof bookingSchema>;

export const RIDER_STATUSES = [
  "requested",
  "booked",
  "assigned",
  "picked_up",
  "out_for_delivery",
  "delivered",
  "cancelled",
  "failed",
  "unavailable",
] as const;

export class RiderDeskError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new RiderDeskError(error.message);
  return data;
}

export async function fetchRiderOverview(): Promise<RiderOverview> {
  return overviewSchema.parse(await call("admin_hl_overview", {}));
}

export async function fetchRiderReadiness(): Promise<RiderReadiness> {
  return readinessSchema.parse(await call("admin_hl_readiness", {}));
}

export async function fetchRiderBookings(status: string | null): Promise<RiderBookingRow[]> {
  return z
    .array(bookingSchema)
    .parse(await call("admin_hl_bookings", { p_status: status, p_limit: 50, p_before: null }));
}

export async function rebookRider(shipmentId: string, reason: string): Promise<void> {
  await call("admin_hl_rebook", { p_shipment_id: shipmentId, p_reason: reason });
}

const returnPickupRowSchema = z.object({
  pickup_id: z.string(),
  return_id: z.string(),
  short_code: z.string(),
  order_no: z.string(),
  seller_name: z.string(),
  provider: z.string().nullish(),
  attempt: z.number(),
  status: z.string(),
  failure_code: z.string().nullish(),
  rider_label: z.string().nullish(),
  fare_paise: z.number().nullish(),
  final_fare_paise: z.number().nullish(),
  cancel_requested: z.boolean(),
  return_status: z.string(),
  created_at: z.string(),
  stuck_reason: z.string().nullish(),
  stuck_minutes: z.number().nullish(),
});
export type ReturnPickupRow = z.infer<typeof returnPickupRowSchema>;

export const RETURN_PICKUP_STATUSES = [
  "requested",
  "booked",
  "assigned",
  "picked_up",
  "delivered",
  "cancelled",
  "failed",
] as const;

/** Rider pickups of returns (migration 0195, api.admin_return_pickups): newest first, no customer data. */
export async function fetchReturnPickups(status: string | null): Promise<ReturnPickupRow[]> {
  return z
    .array(returnPickupRowSchema)
    .parse(await call("admin_return_pickups", { p_status: status, p_limit: 50, p_before: null }));
}

const stuckSchema = z.object({
  count: z.number(),
  items: z.array(
    z.object({
      pickup_id: z.string(),
      return_id: z.string(),
      short_code: z.string(),
      order_no: z.string(),
      seller_name: z.string(),
      attempt: z.number(),
      status: z.string(),
      reason: z.string(),
      minutes: z.number(),
    }),
  ),
});
export type StuckReturnPickups = z.infer<typeof stuckSchema>;

/** Rider pickups of returns that look stuck (migration 0198): a derived read, longest wait first. */
export async function fetchReturnPickupStuck(): Promise<StuckReturnPickups> {
  return stuckSchema.parse(await call("admin_return_pickup_stuck", { p_limit: 50 }));
}
