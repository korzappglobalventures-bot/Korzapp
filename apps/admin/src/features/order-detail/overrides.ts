import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDoneToast } from "../shell/done-toast";
import { z } from "zod";
import { supabase } from "../../lib/supabase";
import { deliveryModeSchema } from "./schema";

/** Staff order overrides (migration 0240, DBSCHEMA C-243). The server decides what is possible; the screen only reflects it. */
export class OverrideApiError extends Error {}

export const REASON_MIN = 10;
export const REASON_MAX = 500;

const blockSchema = z.string().nullable();

export const overrideOptionsSchema = z.object({
  order_id: z.string(),
  status: z.string(),
  payment_method: z.enum(["prepaid", "cod"]),
  can_force_cancel: z.boolean(),
  cancel_block: blockSchema,
  can_fix_address: z.boolean(),
  address_block: blockSchema,
  shipments: z.array(
    z.object({
      shipment_id: z.string(),
      delivery_mode: deliveryModeSchema,
      status: z.string(),
      can_change_mode: z.boolean(),
      mode_block: blockSchema,
      allowed_modes: z.array(z.enum(["SELF", "PICKUP"])),
    }),
  ),
  history: z.array(
    z.object({
      id: z.number(),
      action: z.string(),
      reason: z.string().nullable(),
      at: z.string(),
      by_me: z.boolean(),
      before: z.record(z.string(), z.unknown()).nullable(),
      after: z.record(z.string(), z.unknown()).nullable(),
    }),
  ),
});
export type OverrideOptions = z.infer<typeof overrideOptionsSchema>;

type Failure = { message: string } | null;
const check = (error: Failure) => {
  if (error) throw new OverrideApiError(error.message);
};

export async function fetchOverrideOptions(orderId: string): Promise<OverrideOptions> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("admin_order_override_options", { p_order_id: orderId });
  check(error);
  return overrideOptionsSchema.parse(data);
}

export type OverrideInput =
  | { kind: "cancel"; orderId: string; reason: string }
  | { kind: "address"; orderId: string; address: Record<string, string>; reason: string }
  | { kind: "mode"; shipmentId: string; mode: "SELF" | "PICKUP"; reason: string };

export async function applyOverride(input: OverrideInput): Promise<void> {
  const api = supabase.schema("api");
  const { error } =
    input.kind === "cancel"
      ? await api.rpc("admin_order_force_cancel", {
          p_order_id: input.orderId,
          p_reason: input.reason,
        })
      : input.kind === "address"
        ? await api.rpc("admin_order_fix_address", {
            p_order_id: input.orderId,
            p_address: input.address,
            p_reason: input.reason,
          })
        : await api.rpc("admin_order_change_delivery_mode", {
            p_shipment_id: input.shipmentId,
            p_mode: input.mode,
            p_reason: input.reason,
          });
  check(error);
}

const noRetry = (count: number, err: Error) =>
  !["forbidden", "not_authenticated", "not_found"].includes(err.message) && count < 1;

export const useOverrideOptions = (orderId: string) =>
  useQuery({
    queryKey: ["admin-order-overrides", orderId],
    queryFn: () => fetchOverrideOptions(orderId),
    retry: noRetry,
  });

export function useApplyOverride(orderId: string) {
  const qc = useQueryClient();
  const done = useDoneToast();
  return useMutation({
    mutationFn: applyOverride,
    onSuccess: () => done("orders.overrideApplied"),
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["admin-order-overrides", orderId] }),
        qc.invalidateQueries({ queryKey: ["admin-order-detail", orderId] }),
        qc.invalidateQueries({ queryKey: ["admin-orders"] }),
      ]),
  });
}

/** Turns the server's machine code into a message key under adminWave3Ops.overrides.errors. Raw server text is never shown. */
export function mapOverrideError(
  error: unknown,
):
  | "network"
  | "forbidden"
  | "invalid"
  | "notFound"
  | "invalidState"
  | "manualRequired"
  | "refundInProgress"
  | "modeUnavailable"
  | "sameValue"
  | "stateChange"
  | "unknown" {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "forbidden":
    case "not_authenticated":
      return "forbidden";
    case "invalid_input":
      return "invalid";
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "manual_required":
      return "manualRequired";
    case "refund_in_progress":
      return "refundInProgress";
    case "mode_unavailable":
      return "modeUnavailable";
    case "same_value":
      return "sameValue";
    case "state_change_not_allowed":
      return "stateChange";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}

/** A block code from the options read, as a message key under adminWave3Ops.overrides.blocks. */
export function blockKey(
  code: string | null,
): "invalidState" | "manualRequired" | "refundInProgress" | "modeUnavailable" {
  switch (code) {
    case "manual_required":
      return "manualRequired";
    case "refund_in_progress":
      return "refundInProgress";
    case "mode_unavailable":
      return "modeUnavailable";
    default:
      return "invalidState";
  }
}
