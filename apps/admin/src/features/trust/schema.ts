import { z } from "zod";

/** api.trust_* answers (migration 0206). The customer's phone is masked by the database; nothing else personal is returned. */
export const trustCaseSchema = z.object({
  id: z.string(),
  case_no: z.string(),
  type: z.string(),
  risk_level: z.string(),
  status: z.string(),
  cod_frozen: z.boolean(),
  reviews_suspended: z.boolean(),
  version: z.number(),
  opened_at: z.string(),
  customer_id: z.string(),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
});
export type TrustCase = z.infer<typeof trustCaseSchema>;

export const trustPageSchema = z.object({
  items: z.array(trustCaseSchema),
  next: z.object({ at: z.string(), id: z.string() }).nullable(),
  counts: z.object({ open: z.number(), flagged: z.number(), dismissed: z.number() }),
});
export type TrustPage = z.infer<typeof trustPageSchema>;
export type TrustCursor = NonNullable<TrustPage["next"]>;

export const trustDetailSchema = trustCaseSchema.extend({
  facts: z.object({
    orders: z.number(),
    cod_orders: z.number(),
    failed_cod_deliveries: z.number(),
    returns: z.number(),
    reviews: z.number(),
  }),
  history: z.array(
    z.object({ kind: z.string(), note: z.string(), at: z.string(), by: z.string().nullable() }),
  ),
});
export type TrustDetail = z.infer<typeof trustDetailSchema>;

export const foundCustomerSchema = z.discriminatedUnion("found", [
  z.object({ found: z.literal(false) }),
  z.object({
    found: z.literal(true),
    customer_id: z.string(),
    name: z.string().nullable(),
    phone: z.string().nullable(),
    live_cases: z.number(),
  }),
]);
export type FoundCustomer = z.infer<typeof foundCustomerSchema>;
