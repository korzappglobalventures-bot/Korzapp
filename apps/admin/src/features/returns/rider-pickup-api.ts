import { z } from "zod";
import { supabase } from "../../lib/supabase";

// Staff view of the rider pickups of one return (migration 0195, api.admin_return_pickup_detail) and the two actions of 0194 (request, cancel). The fares come back null for
// a person without delivery.exceptions; the buttons are already ANDed with returns.manage on the server.
const attemptSchema = z.object({
  attempt: z.number(),
  status: z.string(),
  provider: z.string().nullish(),
  failure_code: z.string().nullish(),
  rider_label: z.string().nullish(),
  fare_paise: z.number().nullish(),
  final_fare_paise: z.number().nullish(),
  cancel_requested: z.boolean(),
  cancel_reason: z.string().nullish(),
  created_at: z.string(),
  updated_at: z.string(),
});

const riderPickupSchema = z.object({
  return_id: z.string(),
  money_visible: z.boolean(),
  summary: z.object({
    attempts: z.number(),
    can_request: z.boolean(),
    pickup: z
      .object({
        status: z.string(),
        tracking_url: z.string().nullish(),
        rider_label: z.string().nullish(),
        can_cancel: z.boolean(),
        cancel_requested: z.boolean(),
      })
      .nullish(),
  }),
  attempts: z.array(attemptSchema),
  stuck: z.object({ reason: z.string(), minutes: z.number() }).nullish(),
});
export type RiderPickupDetail = z.infer<typeof riderPickupSchema>;
export type RiderPickupAttempt = z.infer<typeof attemptSchema>;

export class RiderPickupError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new RiderPickupError(error.message);
  return data;
}

export async function fetchRiderPickup(returnId: string): Promise<RiderPickupDetail> {
  return riderPickupSchema.parse(
    await call("admin_return_pickup_detail", { p_return_id: returnId }),
  );
}

export async function requestRiderPickup(returnId: string): Promise<void> {
  await call("request_return_pickup", { p_return_id: returnId });
}

export async function cancelRiderPickup(returnId: string, reason: string): Promise<void> {
  await call("cancel_return_pickup", { p_return_id: returnId, p_reason: reason });
}

export type RiderPickupErrorKey =
  | "forbidden"
  | "notFound"
  | "invalidState"
  | "invalidInput"
  | "off"
  | "attemptsUsed"
  | "mode"
  | "network";

export function mapRiderPickupError(error: unknown): RiderPickupErrorKey {
  switch (error instanceof Error ? error.message : "") {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "invalid_input":
      return "invalidInput";
    case "return_pickup_off":
      return "off";
    case "attempts_used":
      return "attemptsUsed";
    case "mode_not_supported":
      return "mode";
  }
  return "network";
}
