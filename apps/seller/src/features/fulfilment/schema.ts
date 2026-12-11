import { z } from "zod";

/** api.seller_shipment_actions and every fulfilment write (migration 0062). */
export const actionsSchema = z.object({
  shipment_id: z.string(),
  status: z.string(),
  delivery_mode: z.string(),
  is_made_to_order: z.boolean(),
  has_pack_proof: z.boolean(),
  pack_proof_path: z.string().nullable(),
  next: z.array(z.string()),
  dispatch_supported: z.boolean(),
  has_invoice: z.boolean(),
  timeline: z.array(z.object({ status: z.string(), at: z.string() })),
});

/** api.seller_get_invoice. The customer snapshot is what is printed on the invoice. */
export const invoiceSchema = z.object({
  invoice_id: z.string(),
  number: z.string(),
  doc_type: z.string(),
  status: z.string(),
  issued_at: z.string(),
  fy: z.string(),
  seller: z.object({
    legal_name: z.string().nullable(),
    tax_id: z.string().nullable(),
    tax_segment: z.string().nullable(),
    address: z.record(z.string(), z.unknown()).nullable(),
    pincode: z.string().nullable(),
  }),
  customer: z.record(z.string(), z.unknown()).nullable(),
  place_of_supply_state: z.string(),
  taxable_paise: z.number(),
  cgst_paise: z.number(),
  sgst_paise: z.number(),
  igst_paise: z.number(),
  round_off_paise: z.number(),
  total_paise: z.number(),
  irn: z.string().nullable(),
  lines: z.array(
    z.object({
      description: z.string(),
      hsn: z.string(),
      qty: z.number(),
      taxable_paise: z.number(),
      gst_rate_bps: z.number(),
      cgst_paise: z.number(),
      sgst_paise: z.number(),
      igst_paise: z.number(),
    }),
  ),
});

export type ShipmentActions = z.infer<typeof actionsSchema>;
export type Invoice = z.infer<typeof invoiceSchema>;
