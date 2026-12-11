import { z } from "zod";

/** api.kyc_queue (migration 0047): masked data only. There is no PAN, account number, phone or storage path to parse. */
export const kycItemSchema = z.object({
  seller_id: z.string(),
  display_name: z.string(),
  legal_name: z.string().nullable(),
  tax_segment: z.string(),
  home_state_code: z.string(),
  gstin: z.string().nullable(),
  enrolment_number: z.string().nullable(),
  udyam_number: z.string().nullable(),
  pan_last4: z.string().nullable(),
  bank_last4: z.string().nullable(),
  created_by_is_agent: z.boolean(),
  submitted_at: z.string(),
  age_hours: z.number(),
  document_count: z.number(),
  documents_pending: z.number(),
});

export const kycCursorSchema = z.object({ submitted_at: z.string(), seller_id: z.string() });

export const kycPageSchema = z.object({
  items: z.array(kycItemSchema),
  next: kycCursorSchema.nullable(),
});

export type KycItem = z.infer<typeof kycItemSchema>;
export type KycCursor = z.infer<typeof kycCursorSchema>;
export type KycPage = z.infer<typeof kycPageSchema>;
