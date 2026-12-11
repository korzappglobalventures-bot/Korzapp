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
  documents: z.array(
    z.object({ id: z.string(), doc_type: z.string(), status: z.string(), created_at: z.string() }),
  ),
  consent: z.object({ recorded: z.boolean(), at: z.string().nullable() }),
  info_request: z.object({ reason: z.string().nullable(), at: z.string() }).nullable(),
  decision: z
    .object({ outcome: z.string(), reason: z.string().nullable(), at: z.string() })
    .nullable(),
  can_edit: z.boolean(),
  can_submit: z.boolean(),
});

export type Application = z.infer<typeof applicationSchema>;

/** The create RPC answers with the same shape as get_my_application (migration 0048, planned). */
export const createdSchema = applicationSchema;
