import { z } from "zod";
import { supabase } from "../../lib/supabase";

// Rider delivery for the seller (migration 0182). The database never returns a fare or a partner id here.
const bookingSchema = z.object({
  shipment_id: z.string(),
  status: z.string(),
  attempts: z.number(),
  booking: z
    .object({
      status: z.string(),
      tracking_url: z.string().nullish(),
      rider_label: z.string().nullish(),
      failure_code: z.string().nullish(),
      cancel_requested: z.boolean(),
      can_cancel: z.boolean(),
    })
    .nullable(),
  events: z.array(z.object({ status: z.string(), at: z.string(), note: z.string().nullish() })),
});
export type RiderBookingData = z.infer<typeof bookingSchema>;

export class RiderApiError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new RiderApiError(error.message);
  return data;
}

export async function fetchRiderBooking(shipmentId: string): Promise<RiderBookingData> {
  return bookingSchema.parse(await call("seller_delivery_booking", { p_shipment_id: shipmentId }));
}

export async function cancelRiderBooking(
  shipmentId: string,
  reason: string,
  rebook: boolean,
): Promise<RiderBookingData> {
  return bookingSchema.parse(
    await call("seller_cancel_delivery_booking", {
      p_shipment_id: shipmentId,
      p_reason: reason,
      p_rebook: rebook,
    }),
  );
}
