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
  /** Migration 0071. Never carries the code itself. Null before a code exists. */
  delivery: z
    .object({
      code_kind: z.string().nullable(),
      attempts_left: z.number().nullable(),
      locked_until: z.string().nullable(),
      confirmed_at: z.string().nullable(),
      confirmed_received_at: z.string().nullable(),
      handed_to: z.string().nullable(),
      gps_recorded: z.boolean(),
      gps_accuracy_m: z.number().nullable(),
      has_photo: z.boolean().default(false),
      photo_path: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
});

/** api.seller_confirm_delivery: a wrong code is an answer, not an error, so the attempt count survives (migration 0071). */
export const confirmResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().nullish(),
  attempts_left: z.number().nullish(),
  locked_until: z.string().nullish(),
  shipment: actionsSchema.optional(),
});
export type ConfirmResult = z.infer<typeof confirmResultSchema>;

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
