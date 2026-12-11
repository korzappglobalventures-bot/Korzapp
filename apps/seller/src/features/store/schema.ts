// Response parser for api.get_my_store / api.update_store_profile (migration 0043). Parsed at the boundary so a
// changed server shape fails loudly here, not as undefined on screen.
import { z } from "zod";

export const storeProfileSchema = z.object({
  seller_id: z.string(),
  display_name: z.string(),
  slug: z.string(),
  status: z.string(),
  logo_path: z.string().nullable(),
  description: z.string().nullable(),
  maker_story: z.string().nullable(),
  grievance: z.object({
    name: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
  }),
  version: z.number().int().nonnegative(),
  can_edit: z.boolean(),
  updated_at: z.string().nullable(),
});
export type StoreProfile = z.infer<typeof storeProfileSchema>;
