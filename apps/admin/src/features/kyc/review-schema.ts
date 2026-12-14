import { z } from "zod";

/** api.kyc_application / review RPC answers (migration 0053): masked, never a PAN, account number or storage path. */
export const reviewSchema = z.object({
  seller_id: z.string(),
  status: z.string(),
  version: z.number(),
  display_name: z.string(),
  legal_name: z.string().nullable(),
  tax_segment: z.string(),
  home_state_code: z.string(),
  gstin: z.string().nullable(),
  enrolment_number: z.string().nullable(),
  udyam_number: z.string().nullable(),
  pan_last4: z.string().nullable(),
  bank: z
    .object({ holder: z.string(), ifsc: z.string(), account_last4: z.string(), status: z.string() })
    .nullable(),
  warehouse: z
    .object({
      label: z.string(),
      pincode: z.string(),
      address: z.record(z.string(), z.unknown()).optional(),
    })
    .passthrough()
    .nullable(),
  /** The application's event log (kind: created, updated, submitted, resubmitted, ...). Used for the submission date. */
  timeline: z
    .array(z.object({ kind: z.string(), at: z.string(), to_status: z.string().nullish() }))
    .default([]),
  documents: z.array(
    z.object({
      id: z.string(),
      doc_type: z.string(),
      status: z.string(),
      reason: z.string().nullable().optional(),
      created_at: z.string(),
    }),
  ),
  required_documents: z.array(z.string()).default([]),
  missing: z.array(z.string()).default([]),
  info_request: z.object({ reason: z.string().nullable(), at: z.string() }).nullable(),
  decision: z
    .object({ outcome: z.string(), reason: z.string().nullable(), at: z.string() })
    .nullable(),
  created_by_is_agent: z.boolean().default(false),
  own_application: z.boolean().default(false),
});

export type Review = z.infer<typeof reviewSchema>;
