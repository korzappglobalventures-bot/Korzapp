import { z } from "zod";
import { supabase } from "../../lib/supabase";

export class EtaApiError extends Error {}

const etaSchema = z.object({
  shipment_id: z.string(),
  eta: z.object({ from: z.string(), to: z.string() }).nullable(),
});
export type Eta = z.infer<typeof etaSchema>["eta"];

export async function fetchEta(shipmentId: string): Promise<Eta> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("seller_get_delivery_eta", { p_shipment_id: shipmentId });
  if (error) throw new EtaApiError(error.message);
  return etaSchema.parse(data).eta;
}

export async function setEta(a: {
  shipmentId: string;
  from: string;
  to: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_delivery_eta", {
    p_shipment_id: a.shipmentId,
    p_from: a.from,
    p_to: a.to,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new EtaApiError(error.message);
}

export async function clearEta(a: { shipmentId: string; idempotencyKey: string }): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_clear_delivery_eta", {
    p_shipment_id: a.shipmentId,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new EtaApiError(error.message);
}
