import { z } from "zod";
import { supabase } from "../../lib/supabase";

// Courier delivery for the seller (migration 0212, mock courier). The database never returns a fare, a partner id or a note typed by the customer.
const ndrSchema = z
  .object({
    case_id: z.string(),
    attempt_no: z.number(),
    reason: z.string().nullish(),
    status: z.string(),
    reply_by: z.string().nullish(),
    can_reply: z.boolean(),
  })
  .nullish();
const eventsSchema = z.array(
  z.object({ status: z.string(), at: z.string(), note: z.string().nullish() }),
);
const courierSchema = z.object({
  shipment_id: z.string(),
  status: z.string(),
  can_advance: z.boolean(),
  awb: z
    .object({
      code: z.string(),
      courier_name: z.string(),
      status: z.string(),
      weight_g: z.number().nullish(),
      weight_band: z.string().nullish(),
      pickup_scheduled_at: z.string().nullish(),
      delivery_attempts: z.number(),
      tracking_url: z.string().nullish(),
    })
    .nullish(),
  ndr: ndrSchema,
  events: eventsSchema,
});
export type CourierData = z.infer<typeof courierSchema>;

const labelSchema = z.object({
  awb_code: z.string(),
  courier_name: z.string(),
  order_no: z.union([z.string(), z.number()]).nullish(),
  weight_g: z.number().nullish(),
  payment: z.string(),
  pickup_scheduled_at: z.string().nullish(),
  from: z.object({
    shop: z.string().nullish(),
    address: z.record(z.string(), z.unknown()).nullish(),
    pincode: z.string().nullish(),
  }),
  to: z.object({
    name: z.string().nullish(),
    phone: z.string().nullish(),
    line1: z.string().nullish(),
    line2: z.string().nullish(),
    city: z.string().nullish(),
    pincode: z.string().nullish(),
  }),
  items: z.number(),
});
export type CourierLabel = z.infer<typeof labelSchema>;

const advanceSchema = z
  .object({ result: z.string(), shipment_status: z.string().nullish() })
  .passthrough();

export class CourierApiError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new CourierApiError(error.message);
  return data;
}

export async function fetchCourier(shipmentId: string): Promise<CourierData> {
  return courierSchema.parse(await call("seller_courier", { p_shipment_id: shipmentId }));
}

export async function fetchCourierLabel(shipmentId: string): Promise<CourierLabel> {
  return labelSchema.parse(await call("seller_courier_label", { p_shipment_id: shipmentId }));
}

/** The tester's "Advance now" (dev only; the database refuses it anywhere else). */
export async function advanceCourier(shipmentId: string, assume: "reattempt" | "return" | null) {
  return advanceSchema.parse(
    await call("dev_courier_advance", { p_shipment_id: shipmentId, p_assume_reply: assume }),
  );
}
