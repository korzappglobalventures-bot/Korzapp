import { z } from "zod";

/** api.get_my_application (migration 0047). Never carries a PAN, an account number or a storage path. */
export const applicationSchema = z.object({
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
  /** The pickup address (api.application_json 'warehouse'); null until the seller adds one. */
  warehouse: z
    .object({ label: z.string(), address: z.record(z.string(), z.unknown()), pincode: z.string() })
    .nullable()
    .default(null),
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
  /** What submit_kyc still lacks: legal_name, pan, gstin, enrolment_number, udyam_number, consent, document:<type> (migration 0053). */
  missing: z.array(z.string()).default([]),
  consent: z.object({ recorded: z.boolean(), at: z.string().nullable() }),
  info_request: z.object({ reason: z.string().nullable(), at: z.string() }).nullable(),
  decision: z
    .object({ outcome: z.string(), reason: z.string().nullable(), at: z.string() })
    .nullable(),
  can_edit: z.boolean(),
  can_submit: z.boolean(),
});

export type Application = z.infer<typeof applicationSchema>;
