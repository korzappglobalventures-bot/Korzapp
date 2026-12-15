import { z } from "zod";

/** api.admin_customers_list (migration 0127): the phone is masked, there is no email, street, pincode or free text in a row. */
export const customerItemSchema = z.object({
  customer_id: z.string(),
  display_name: z.string().nullable(),
  phone_masked: z.string().nullable(),
  city: z.string().nullable(),
  state_code: z.string().nullable(),
  orders: z.number(),
  status: z.string(),
  created_at: z.string(),
});
export type CustomerItem = z.infer<typeof customerItemSchema>;

export const customersCursorSchema = z.object({ k: z.string(), id: z.string() });
export type CustomersCursor = z.infer<typeof customersCursorSchema>;

export const customersPageSchema = z.object({
  items: z.array(customerItemSchema),
  next: customersCursorSchema.nullable(),
  total: z.number(),
  total_capped: z.boolean(),
});
export type CustomersPage = z.infer<typeof customersPageSchema>;

const erasureSchema = z.object({
  state: z.enum(["none", "requested", "erased"]),
  requested_at: z.string().nullable(),
  runs_at: z.string().nullable(),
  completed_at: z.string().nullable(),
});

/** An erased account: only the id, the status, the created date and the erasure dates. */
const erasedDetailSchema = z.object({
  customer_id: z.string(),
  status: z.literal("erased"),
  created_at: z.string(),
  erasure: erasureSchema,
});

const liveDetailSchema = z.object({
  customer_id: z.string(),
  display_name: z.string().nullable(),
  phone_masked: z.string().nullable(),
  status: z.string(),
  created_at: z.string(),
  marketing_consent: z.boolean(),
  consents: z.array(z.object({ purpose: z.string(), granted: z.boolean(), at: z.string() })),
  default_address: z.object({ city: z.string(), state_code: z.string() }).nullable(),
  counts: z.object({
    orders: z.number(),
    delivered: z.number(),
    cancelled: z.number(),
    tickets_open: z.number(),
    grievances_open: z.number(),
    reviews: z.number(),
    wishlist: z.number(),
  }),
  recent_orders: z.array(
    z.object({
      order_id: z.string(),
      order_no: z.string(),
      placed_at: z.string(),
      status: z.string(),
      total_paise: z.number(),
    }),
  ),
  recent_tickets: z.array(
    z.object({
      ticket_id: z.string(),
      ticket_no: z.string(),
      category: z.string(),
      status: z.string(),
      created_at: z.string(),
    }),
  ),
  erasure: erasureSchema,
});

/** api.admin_customer_detail (migration 0127). An erased account answers with the short shape. */
export const customerDetailSchema = z.union([erasedDetailSchema, liveDetailSchema]);
export type CustomerDetail = z.infer<typeof customerDetailSchema>;
export type LiveCustomerDetail = z.infer<typeof liveDetailSchema>;

export const isErased = (d: CustomerDetail): d is z.infer<typeof erasedDetailSchema> =>
  !("recent_orders" in d);
