import { z } from "zod";

export const deliveryModeSchema = z.enum(["SELF", "HYPERLOCAL", "PICKUP", "COURIER"]);

export const adminOrderDetailItemSchema = z.object({
  title: z.string(),
  variant: z.record(z.string(), z.unknown()),
  qty: z.number().int().positive(),
  seller_id: z.string(),
  seller_name: z.string().nullable(),
  unit_price_paise: z.number().int().nonnegative(),
  line_total_paise: z.number().int().nonnegative(),
});

export const adminOrderDetailShipmentSchema = z.object({
  shipment_id: z.string(),
  seller_id: z.string(),
  seller_name: z.string().nullable(),
  status: z.string(),
  delivery_mode: deliveryModeSchema,
  payment_method: z.enum(["prepaid", "cod"]),
  cod_amount_paise: z.number().int().nonnegative(),
  promise_at: z.string().nullable(),
  delivered_at: z.string().nullable(),
  created_at: z.string(),
  // 0112: the delivery slot the customer chose (IST), or null. Optional so an older database still parses.
  slot: z
    .object({ day: z.string(), label: z.string().nullable(), from: z.string(), to: z.string() })
    .nullable()
    .optional(),
});

export const adminOrderDetailInvoiceSchema = z.object({
  number: z.string(),
  status: z.string(),
});

export const adminOrderDetailShipToSchema = z.object({
  name: z.string(),
  phone_e164: z.string().nullable().optional(),
  line1: z.string(),
  line2: z.string().nullable().optional(),
  landmark: z.string().nullable().optional(),
  city: z.string(),
  state_code: z.string(),
  pincode: z.string(),
});

export const adminOrderDetailSchema = z.object({
  order_id: z.string(),
  order_no: z.string(),
  status: z.string(),
  payment_method: z.enum(["prepaid", "cod"]),
  placed_at: z.string(),
  tax_mode: z.string(),
  customer: z.object({ name: z.string().nullable(), phone_e164: z.string().nullable() }),
  ship_to: adminOrderDetailShipToSchema,
  totals: z.object({
    items_paise: z.number().int().nonnegative(),
    delivery_fee_paise: z.number().int().nonnegative(),
    cod_fee_paise: z.number().int().nonnegative(),
    round_off_paise: z.number().int(),
    grand_total_paise: z.number().int().nonnegative(),
  }),
  items: z.array(adminOrderDetailItemSchema),
  shipments: z.array(adminOrderDetailShipmentSchema),
  invoices: z.array(adminOrderDetailInvoiceSchema),
  // 0298: the repeat-cancellation fee of this order (charged) or of an earlier order its cash carries (carried). Optional so an older database still parses.
  cancellation_fees: z
    .array(
      z.object({
        kind: z.enum(["charged", "carried"]),
        amount_paise: z.number().int().nonnegative(),
        status: z.string(),
        other_order_no: z.string().nullable(),
      }),
    )
    .optional(),
});

export type AdminOrderDetail = z.infer<typeof adminOrderDetailSchema>;
export type AdminOrderDetailItem = z.infer<typeof adminOrderDetailItemSchema>;
export type AdminOrderDetailShipment = z.infer<typeof adminOrderDetailShipmentSchema>;
