import { z } from "zod";

/** api.seller_my_licences (migration 0254): the shop's licence checklist, read only, with no staff identity. */
export const licenceRowSchema = z.object({
  code: z.string(),
  name: z.string(),
  required: z.boolean(),
  required_count: z.number(),
  categories: z.array(z.string()),
  status: z.enum(["missing", "unverified", "verified", "expired"]),
  number: z.string().nullable(),
  expires_on: z.string().nullable(),
  entered_at: z.string().nullable(),
  verified_at: z.string().nullable(),
});
export const licencesSchema = z.object({ checklist: z.array(licenceRowSchema) });
export type LicenceRow = z.infer<typeof licenceRowSchema>;
