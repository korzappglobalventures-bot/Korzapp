import { supabase } from "../../lib/supabase";
import {
  detailSchema,
  queueSchema,
  type Detail,
  type ExceptionKind,
  type Queue,
  type QueueCursor,
} from "./schema";

/** PostgREST errors carry the machine code in `message`. */
export class DeliveryExceptionApiError extends Error {}
export const QUEUE_PAGE_SIZE = 25;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new DeliveryExceptionApiError(error.message);
  return data;
}

export async function fetchQueue(
  kind: ExceptionKind | null,
  after: QueueCursor | null,
): Promise<Queue> {
  return queueSchema.parse(
    await call("admin_delivery_exceptions_queue", {
      p_kind: kind,
      p_limit: QUEUE_PAGE_SIZE,
      p_after: after,
    }),
  );
}

export async function fetchDetail(shipmentId: string): Promise<Detail> {
  return detailSchema.parse(
    await call("admin_delivery_exception_detail", { p_shipment_id: shipmentId }),
  );
}

export async function retryDelivery(shipmentId: string, reason: string): Promise<Detail> {
  return detailSchema.parse(
    await call("admin_retry_delivery", { p_shipment_id: shipmentId, p_reason: reason }),
  );
}

export async function unlockDeliveryCode(shipmentId: string, reason: string): Promise<Detail> {
  return detailSchema.parse(
    await call("admin_unlock_delivery_code", { p_shipment_id: shipmentId, p_reason: reason }),
  );
}
