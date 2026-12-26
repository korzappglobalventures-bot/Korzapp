import { z } from "zod";

/** api.admin_holidays_list (migration 0255). */
export const holidaysSchema = z.object({
  limit: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      on_date: z.string(),
      name: z.string(),
      note: z.string().nullable(),
      by_you: z.boolean(),
    }),
  ),
});
export type Holiday = z.infer<typeof holidaysSchema>["items"][number];

/** api.admin_fee_bands_list (migration 0255). */
export const feeBandsSchema = z.object({
  limit: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      min_paise: z.number(),
      max_paise: z.number().nullable(),
      fee_paise: z.number(),
      note: z.string().nullable(),
      by_you: z.boolean(),
    }),
  ),
});
export type FeeBand = z.infer<typeof feeBandsSchema>["items"][number];

/** api.admin_pincodes_list (migration 0256). */
export const pincodesSchema = z.object({
  items: z.array(
    z.object({
      pincode: z.string(),
      note: z.string().nullable(),
      added_at: z.string(),
      by_you: z.boolean(),
    }),
  ),
  next: z.string().nullable(),
  total: z.number(),
  limit: z.number(),
});
export type PincodeKind = "served" | "cod";

/** api.admin_pincodes_add. */
export const pincodesAddedSchema = z.object({
  added: z.number(),
  already_there: z.number(),
  invalid: z.array(z.string()),
  invalid_count: z.number(),
});
export type PincodesAdded = z.infer<typeof pincodesAddedSchema>;
