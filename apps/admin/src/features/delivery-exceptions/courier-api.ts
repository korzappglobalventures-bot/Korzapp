import { z } from "zod";
import { supabase } from "../../lib/supabase";

// Courier delivery desk (migration 0212, mock courier): overview, waybill list and the tester's "Advance now". Staff only (delivery.exceptions, AAL2).
const overviewSchema = z.object({
  on: z.boolean(),
  enabled_row: z.boolean().nullish(),
  kill_switch: z.boolean(),
  bands_ok: z.boolean(),
  dev_ok: z.boolean(),
  accounts: z.array(
    z.object({
      provider: z.string(),
      status: z.string(),
      api_version: z.string().nullish(),
      secret_name: z.string().nullish(),
    }),
  ),
  awb_24h: z.record(z.string(), z.number()),
  open_ndr: z.number(),
  config: z.record(z.string(), z.unknown()),
});
export type CourierOverview = z.infer<typeof overviewSchema>;

const rowSchema = z.object({
  awb_id: z.string(),
  shipment_id: z.string(),
  order_no: z.union([z.string(), z.number()]),
  seller_name: z.string(),
  awb_code: z.string(),
  courier_name: z.string(),
  status: z.string(),
  weight_g: z.number().nullish(),
  delivery_attempts: z.number(),
  fare_paise: z.number().nullish(),
  created_at: z.string(),
  shipment_status: z.string(),
  ndr_open: z.boolean(),
});
export type CourierRow = z.infer<typeof rowSchema>;

export const COURIER_STATUSES = [
  "booked",
  "pickup_scheduled",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivery_attempt_failed",
  "delivered",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "lost",
  "damaged",
] as const;

export class CourierDeskError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new CourierDeskError(error.message);
  return data;
}

export async function fetchCourierOverview(): Promise<CourierOverview> {
  return overviewSchema.parse(await call("admin_courier_overview", {}));
}

export async function fetchCourierList(status: string | null): Promise<CourierRow[]> {
  return z
    .array(rowSchema)
    .parse(await call("admin_courier_list", { p_status: status, p_limit: 50, p_before: null }));
}

/** The tester's "Advance now" (dev only; the database refuses it anywhere else). */
export async function advanceCourierShipment(
  shipmentId: string,
  assume: "reattempt" | "return" | null,
): Promise<void> {
  await call("dev_courier_advance", { p_shipment_id: shipmentId, p_assume_reply: assume });
}
